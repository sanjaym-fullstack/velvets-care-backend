const {
    Files,
    Appointments,
    Users,
    Doctors,
    Doctorsavailability,
    Specialization

} = require('../models')
const {
    Op
} = require('sequelize')
const {
    FileFunctions, JWTFunctions, RazorpayFunctions, AgoraFunctions, NotificationHelper, GoogleCalendarHelper, stripSensitive, normalizeFee
} = require('../helpers');
const { transitionWithFullRefund, retryAppointmentRefund, refundSummary, ClientError, clientMessage } = require('../helpers/appointment_refund');
const { attachRefundStats, applyPaymentState } = require('../helpers/payment_refund_stats');
const { constants } = require('../config');

const REJECTABLE_STATUSES = constants.APPOINTMENT.REJECTABLE_STATUSES;
const REFUND = constants.REFUND;
const CANCELLABLE_STATUSES = REFUND.CANCELLABLE_STATUSES;
const NO_SHOW_STATUSES = REFUND.NO_SHOW_STATUSES;

// Statuses that actually occupy a doctor's slot. Everything else - cancelled,
// rejected, missed, completed - has been given up, so that date/time must be
// bookable again. Every availability check must use this list, otherwise a
// cancelled appointment keeps blocking its own slot.
const ACTIVE_STATUSES = ['pending', 'approved'];
const Razorpay = require('razorpay');
require('dotenv/config');
const razorpay = new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_SECRET
});

const normalizeDate = (dateStr) => {
    // Handle MM/DD/YYYY or DD/MM/YYYY
    if (dateStr.includes('/')) {
        const parts = dateStr.split('/');
        // If first part > 12, it's DD/MM/YYYY, otherwise assume MM/DD/YYYY
        if (parseInt(parts[0]) > 12) {
            const [day, month, year] = parts;
            return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
        } else {
            const [month, day, year] = parts;
            return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
        }
    }
    // Handle DD-MM-YYYY or MM-DD-YYYY
    if (dateStr.includes('-') && dateStr.split('-')[0].length === 2) {
        const parts = dateStr.split('-');
        // If first part > 12, it's DD-MM-YYYY, otherwise assume MM-DD-YYYY
        if (parseInt(parts[0]) > 12) {
            const [day, month, year] = parts;
            return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
        }
        const [month, day, year] = parts;
        return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
    }
    // Handle YYYY-MM-DD or other formats
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return dateStr;
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
};

// Parse any date format to a Date object using normalizeDate first
const parseAnyDate = (dateStr) => {
    const normalized = normalizeDate(dateStr);
    return new Date(normalized + 'T00:00:00');
};

// Convert any time string to 24h number (e.g., "3:00 PM" → 1500, "18:00" → 1800, "10:00 AM" → 1000)
const to24Hour = (timeStr) => {
    const hasAMPM = /[AP]M/i.test(timeStr);
    const num = parseInt(timeStr.replace(/[:\s]/g, '').replace(/[APap][Mm]/g, ''));
    if (!hasAMPM) return num; // already 24h format like "10:00" or "18:00"
    const isPM = /PM/i.test(timeStr);
    let val = num;
    if (isPM && val < 1200) val += 1200;
    if (!isPM && val === 1200) val = 0; // 12:00 AM → 0
    return val;
};


const precheckAndCreateOrder = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        const { doctor_id, appointment_date, appointment_time } = req.payload;
        if (new Date(normalizeDate(appointment_date)) < new Date(normalizeDate(new Date().toISOString()))) throw new Error('Booking for past date is not allowed');
        const user = await Users.findOne({ where: { id: session_user.user_id } });
        const doctor = await Doctors.findOne({
            where:
                { id: doctor_id },
            raw: true
        });
        if (!user || !doctor) throw new Error('Invalid user or doctor');
        if (doctor.status === false || doctor.verified === false) throw new Error('Doctor is not available');

        const appointmentDate = parseAnyDate(appointment_date);
        const appointmentDay = appointmentDate.toLocaleDateString('en-IN', { weekday: 'long' });
        const availability = await Doctorsavailability.findOne({
            where: {
                doctor_id,
                day: appointmentDay
            }
        });
        if (!availability) throw new Error('Doctor is not available on this day');
        const AMPM = appointment_time.includes('AM') ? 'AM' : 'PM';
        const time = appointment_time.split(' ')[0];

        // Convert all to 24h for proper comparison
        const req24 = to24Hour(appointment_time);
        const start24 = to24Hour(availability.start_time);
        const end24 = to24Hour(availability.end_time);

        if (req24 < start24 || req24 >= end24) {
            throw new Error(`Doctor is available from ${availability.start_time} to ${availability.end_time}. Please select a time within this window.`);
        }
        const existingAppointment = await Appointments.findOne({
            where: {
                doctor_id,
                appointment_date: { [Op.like]: `${normalizeDate(appointment_date)}%` },
                appointment_time,
                status: { [Op.in]: ACTIVE_STATUSES }
            }
        });

        if (existingAppointment) throw new Error('Slot already booked');
        const amount = doctor.consultation_fee || 500;
        const order = await RazorpayFunctions.createRazorpayOrder(amount);

        return res.response({
            success: true,
            message: 'Doctor available. Proceed to payment.',
            data: order
        });
    } catch (error) {
        console.log(error);
        return res.response({ success: false, message: error.message || 'Something went wrong' }).code(200);
    }
};

const confirmAppointment = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const {
            doctor_id,
            appointment_date,
            appointment_time,
            reason,
            status,
            order_id,
            payment_id,
            payment_signature,
            consultation_modes
        } = req.payload;

        const doctor = await Doctors.findOne({ where: { id: doctor_id } });
        if (!doctor) throw new Error('Doctor not found');
        if (doctor.status === false || doctor.verified === false) throw new Error('Doctor is not available');
        const fee = doctor.consultation_fee || 500;

        const appointment = await Appointments.create({
            doctor_id,
            patient_id: session_user.user_id,
            appointment_date: normalizeDate(appointment_date),
            appointment_time,
            reason,
            status: 'pending',
            payment_id,
            order_id,
            payment_signature,
            payment_status: 'paid',
            consultation_fee: fee,
            consultation_modes
        });

        await Doctors.update(
            { total_earnings: (doctor.total_earnings || 0) + fee },
            { where: { id: doctor_id } }
        );

        const patient = await Users.findByPk(session_user.user_id);
        NotificationHelper.sendToUser(session_user.user_id,
            'Appointment Booked',
            `Your appointment with Dr. ${doctor.full_name} on ${appointment_date} at ${appointment_time} has been booked.`,
            { appointment_id: appointment.id }
        );
        NotificationHelper.sendToDoctor(doctor_id,
            'New Appointment',
            `New appointment booked by ${patient?.name || 'a patient'} on ${appointment_date} at ${appointment_time}.`,
            { appointment_id: appointment.id }
        );

        GoogleCalendarHelper.createCalendarEvent(appointment, doctor, patient).catch(e =>
            console.error('Google Calendar event creation failed (non-blocking):', e.message)
        );

        return res.response({
            success: true,
            message: 'Appointment booked successfully',
            data: applyPaymentState(appointment)
        });
    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(200);
    }
};


const getDoctorAppointments = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const doctor_id = session_user.doctor_id;
        if (!doctor_id) throw new Error('Doctor ID is required');

        /* -------------------------------
           FETCH APPOINTMENTS
        -------------------------------- */
        const appointments = await Appointments.findAll({
            where: { doctor_id },
            include: [
                {
                    model: Users,
                    attributes: { exclude: ['access_token', 'refresh_token'] },
                    include: [{ model: Files }]
                }
            ],
            order: [['appointment_date', 'ASC'], ['appointment_time', 'ASC']],
            raw: true,
            nest: true
        });

        const categorized = {
            new: [],
            upcoming: [],
            history: []
        };

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        /* -------------------------------
           ENRICH + CATEGORIZE
        -------------------------------- */
        for (const appt of appointments) {

            const profile_image_url = appt.user?.file?.files_url
                ? await FileFunctions.getFromS3(appt.user.file.files_url)
                : null;

            const enriched = {
                ...appt,
                user: {
                    ...appt.user,
                    profile_image_url,
                    file: appt.user?.file ? {
                        ...appt.user.file,
                        files_url: profile_image_url || appt.user.file.files_url
                    } : appt.user?.file
                }
            };

            applyPaymentState(enriched);

            const apptDate = new Date(appt.appointment_date);
            apptDate.setHours(0, 0, 0, 0);

            const status = appt.status; // e.g. PENDING, APPROVED, COMPLETED, CANCELLED

            /* -------------------------------
               HISTORY
               - Date crossed
               - OR completed / cancelled
            -------------------------------- */
            if (
                apptDate < today ||
                ['COMPLETED', 'CANCELLED'].includes(status)
            ) {
                categorized.history.push(enriched);
                continue;
            }

            /* -------------------------------
               NEW (NOT APPROVED)
            -------------------------------- */
            if (status !== 'APPROVED') {
                categorized.new.push(enriched);
                continue;
            }

            /* -------------------------------
               UPCOMING (APPROVED + FUTURE/TODAY)
            -------------------------------- */
            categorized.upcoming.push(enriched);
        }

        return h.response({
            success: true,
            message: 'Doctor appointments fetched successfully',
            data: categorized
        }).code(200);

    } catch (error) {
        console.error('Fetch doctor appointments error:', error);
        return h.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(500);
    }
};



const DoctorApproval = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const appointmentId = req.params.id;
        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) {
            throw new Error('Appointment not found');
        }
        let doctor_id = null;
        if (session_user.role !== 'ADMIN') {
            doctor_id = session_user.doctor_id;
            if (appointment.doctor_id !== doctor_id) {
                throw new Error('Unauthorized: This is not your appointment');
            }
        } else {
            doctor_id = appointment.doctor_id;
        }
        if (appointment.status !== 'pending') {
            throw new Error(`Only pending appointments can be approved. Current status: ${appointment.status}`);
        }
        // Update status to approved
        const updatedAppointment = await Appointments.update({
            status: 'approved'
        }, { where: { id: appointmentId } });

        NotificationHelper.sendToUser(appointment.patient_id,
            'Appointment Approved',
            `Your appointment on ${appointment.appointment_date} at ${appointment.appointment_time} has been approved.`,
            { appointment_id: appointment.id }
        );

        NotificationHelper.sendToDoctor(appointment.doctor_id,
            'Appointment Approved',
            `You have approved the appointment on ${appointment.appointment_date} at ${appointment.appointment_time}.`,
            { appointment_id: appointment.id }
        );

        return h.response({
            success: true,
            message: 'Appointment approved successfully',
            data: updatedAppointment
        });
    } catch (error) {
        console.error(error);
        return h.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(200);
    }
};

const updateAppointmentDateTime = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (session_user.role !== 'ADMIN') throw new Error('Unauthorized: Only admin can update appointment date and time');
        const appointmentId = req.params.id;

        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) {
            throw new Error('Appointment not found');
        }

        // check the slot is available or not
        // Implementation for slot availability check goes here
        const { doctor_id } = appointment;
        const { appointment_date, appointment_time } = req.payload;

        const appointmentDate = parseAnyDate(appointment_date);
        const appointmentDay = appointmentDate.toLocaleDateString('en-IN', { weekday: 'long' });
        const availability = await Doctorsavailability.findOne({
            where: {
                doctor_id,
                day: appointmentDay
            }
        });
        if (!availability) throw new Error('Doctor is not available on this day');

        const AMPM = appointment_time.includes('AM') ? 'AM' : 'PM';
        const time = appointment_time.split(' ')[0];

        // Convert all to 24h for proper comparison
        const req24 = to24Hour(appointment_time);
        const start24 = to24Hour(availability.start_time);
        const end24 = to24Hour(availability.end_time);

        if (req24 < start24 || req24 >= end24) {
            throw new Error(`Doctor is available from ${availability.start_time} to ${availability.end_time}. Please select a time within this window.`);
        }
        const existingAppointment = await Appointments.findOne({
            where: {
                doctor_id,
                appointment_date: { [Op.like]: `${normalizeDate(appointment_date)}%` },
                appointment_time,
                status: { [Op.in]: ACTIVE_STATUSES }
            }
        });

        if (existingAppointment) throw new Error('Slot already booked');

        await appointment.update({ appointment_date, appointment_time });
        return h.response({
            success: true,
            message: 'Appointment date and time updated successfully',
            data: applyPaymentState(appointment)
        });
    } catch (error) {
        console.error(error);
        return h.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(200);
    }
}

const UpdateAppointmentStatus = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new ClientError('Session expired');

        const doctor_id = session_user.doctor_id;
        const { appointmentId } = req.params;
        const { status } = req.payload;

        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) {
            throw new ClientError('Appointment not found');
        }
        if (session_user.role !== 'ADMIN' && appointment.doctor_id !== doctor_id) {
            throw new ClientError('Unauthorized: This is not your appointment');
        }
        if (!['approved'].includes(appointment.status)) {
            throw new ClientError(`Only approved appointments can have status updated. Current status: ${appointment.status}`);
        }
        if (!['completed', 'no_show'].includes(status)) {
            throw new ClientError('Invalid status. Allowed values are: completed, no_show');
        }

        if (status === 'no_show') {
            // A missed appointment is refunded in full, through the same shared
            // flow as cancel/reject so the refund cannot be issued twice.
            const { refund } = await transitionWithFullRefund(appointment, {
                fromStatuses: NO_SHOW_STATUSES,
                toStatus: 'no_show',
                cancelBy: 'doctor',
                reason: REFUND.REASONS.NO_SHOW,
                buildNotification: ({ id, amount, status: refundState, percent }) => (amount > 0 && refundState === 'processed'
                    ? {
                        title: 'Missed Appointment - Refund Initiated',
                        body: `You missed your appointment on ${appointment.appointment_date} at ${appointment.appointment_time}. A full refund of ₹${amount} (${percent}%) has been initiated.`,
                        extras: { appointment_id: appointment.id, refund_amount: amount, refund_id: id, refund_percent: percent },
                    }
                    : {
                        title: 'Missed Appointment',
                        body: `You missed your appointment on ${appointment.appointment_date} at ${appointment.appointment_time}. Please reschedule.`,
                        extras: { appointment_id: appointment.id },
                    }),
            });

            NotificationHelper.sendToDoctor(appointment.doctor_id,
                'Patient No-Show',
                `The patient did not attend the appointment on ${appointment.appointment_date} at ${appointment.appointment_time}.` +
                (refund.amount > 0 && refund.status === 'processed' ? ` A full refund of ₹${refund.amount} was issued.` : ''),
                { appointment_id: appointment.id }
            );

            return h.response({
                success: true,
                message: refund.amount > 0 && refund.status === 'processed'
                    ? `Appointment marked as missed. Full refund of ₹${refund.amount} (100%) initiated.`
                    : 'Appointment status updated successfully',
                data: applyPaymentState(appointment),
                refund: refundSummary(refund)
            });
        }

        // Update status to completed
        await appointment.update({ status: 'completed' });

        NotificationHelper.sendToUser(appointment.patient_id,
            'Appointment Completed',
            `Your appointment on ${appointment.appointment_date} at ${appointment.appointment_time} has been marked as completed.`,
            { appointment_id: appointment.id }
        );
        NotificationHelper.sendToDoctor(appointment.doctor_id,
            'Appointment Completed',
            `Your appointment on ${appointment.appointment_date} at ${appointment.appointment_time} has been marked as completed.`,
            { appointment_id: appointment.id }
        );

        return h.response({
            success: true,
            message: 'Appointment status updated successfully',
            data: applyPaymentState(appointment)
        });
    } catch (error) {
        console.error(error);
        return h.response({
            success: false,
            message: clientMessage(error, 'Unable to update the appointment status. Please try again.')
        }).code(200);
    }
};

const doctoreject = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new ClientError('Session expired');

        const appointmentId = req.params.id;
        const { cancel_reason } = req.payload;

        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) {
            throw new ClientError('Appointment not found');
        }

        let doctor_id = null;
        if (session_user.role !== 'ADMIN') {
            doctor_id = session_user.doctor_id;
            if (appointment.doctor_id !== doctor_id) {
                throw new ClientError('Unauthorized: This is not your appointment');
            }
        } else {
            doctor_id = appointment.doctor_id;
        }

        if (!REJECTABLE_STATUSES.includes(appointment.status)) {
            throw new ClientError(`Only ${REJECTABLE_STATUSES.join('/')} appointments can be rejected. Current status: ${appointment.status}`);
        }

        // Shared with the auto-reject sweep and the missed-appointment flow:
        // atomic status claim + 100% refund + calendar cleanup + notification.
        const { refund } = await transitionWithFullRefund(appointment, {
            fromStatuses: REJECTABLE_STATUSES,
            toStatus: 'rejected',
            cancelBy: 'doctor',
            reason: cancel_reason || REFUND.REASONS.REJECT,
            buildNotification: ({ id, amount, status, percent }) => (amount > 0 && status === 'processed'
                ? {
                    title: 'Appointment Rejected - Refund Initiated',
                    body: `Your appointment on ${appointment.appointment_date} at ${appointment.appointment_time} was rejected by the doctor. A full refund of ₹${amount} (${percent}%) has been initiated.`,
                    extras: { appointment_id: appointment.id, refund_amount: amount, refund_id: id, refund_percent: percent },
                }
                : {
                    title: 'Appointment Rejected',
                    body: `Your appointment on ${appointment.appointment_date} at ${appointment.appointment_time} has been rejected. Reason: ${cancel_reason || 'N/A'}`,
                    extras: { appointment_id: appointment.id },
                }),
        });

        return h.response({
            success: true,
            message: refund.amount > 0 && refund.status === 'processed'
                ? `Appointment rejected. Full refund of ₹${refund.amount} (100%) initiated.`
                : 'Appointment rejected successfully',
            data: applyPaymentState(appointment),
            refund: refundSummary(refund)
        });
    } catch (error) {
        console.error(error);
        return h.response({
            success: false,
            message: clientMessage(error, 'Unable to reject the appointment. Please try again.')
        }).code(200);
    }
}

const cancelAppointmentByUser = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new ClientError('Session expired');


        const appointmentId = req.params.id;
        const { cancel_reason } = req.payload;
        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) {
            throw new ClientError('Appointment not found');
        }

        let user_id = null;

        if (session_user.role !== 'ADMIN') {
            user_id = session_user.user_id;
        } else {
            user_id = appointment.patient_id;
        }

        if (appointment.patient_id !== user_id) {
            throw new ClientError('Unauthorized: This is not your appointment');
        }

        // Only a still-open appointment can be cancelled. Completed, missed and
        // already-rejected appointments are history and must not be flipped.
        if (!CANCELLABLE_STATUSES.includes(appointment.status)) {
            throw new ClientError(`Only ${CANCELLABLE_STATUSES.join('/')} appointments can be cancelled. Current status: ${appointment.status}`);
        }

        // Once the appointment slot has passed it can no longer be cancelled.
        const apptDateTime = new Date(`${appointment.appointment_date}T${appointment.appointment_time}`);
        if (apptDateTime.getTime() <= Date.now()) {
            throw new ClientError('This appointment slot has already passed and can no longer be cancelled');
        }

        // Shared with reject / auto-reject / no-show: atomic status claim plus a
        // 100% refund of whatever was actually paid.
        const { refund } = await transitionWithFullRefund(appointment, {
            fromStatuses: CANCELLABLE_STATUSES,
            toStatus: 'cancelled',
            cancelBy: 'patient',
            reason: cancel_reason || REFUND.REASONS.CANCEL,
            buildNotification: ({ id, amount, status, percent }) => (amount > 0 && status === 'processed'
                ? {
                    title: 'Refund Initiated',
                    body: `Your refund of ₹${amount} (${percent}%) for appointment #${appointment.id} has been initiated. It will be credited in 5-7 business days.`,
                    extras: { appointment_id: appointment.id, refund_amount: amount, refund_id: id, refund_percent: percent },
                }
                : {
                    title: 'Appointment Cancelled',
                    body: `Your appointment #${appointment.id} has been cancelled. No refund applicable as per cancellation policy.`,
                    extras: { appointment_id: appointment.id },
                }),
        });

        // Notify doctor of the cancellation
        NotificationHelper.sendToDoctor(appointment.doctor_id,
            'Appointment Cancelled',
            `An appointment on ${appointment.appointment_date} at ${appointment.appointment_time} has been cancelled by the patient. Reason: ${cancel_reason || 'N/A'}`,
            { appointment_id: appointment.id }
        );

        const refunded = refund.amount > 0 && refund.status === 'processed';
        return h.response({
            success: true,
            message: refunded
                ? `Appointment cancelled. Full refund of ₹${refund.amount} (100%) initiated.`
                : 'Appointment cancelled. No refund applicable.',
            data: applyPaymentState(appointment),
            refund: refundSummary(refund)
        });

    } catch (error) {
        console.error(error);
        return h.response({
            success: false,
            message: clientMessage(error, 'Unable to cancel the appointment. Please try again.')
        }).code(500);
    }
};

const getadminAppointments = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const { page, limit, searchquery, doctor_id, status, date, patient_id } = req.query;
        if (!page || !limit) throw new Error('Page and limit are required');

        let filter = {};
        if (doctor_id) filter.doctor_id = doctor_id;
        if (status) filter.status = status;
        if (patient_id) filter.patient_id = patient_id;
        if (date) {
            const normalizedDate = normalizeDate(date);
            filter.appointment_date = { [Op.like]: `${normalizedDate}%` };
        }

        const total_count = await Appointments.count({ where: filter });

        // Paginated page data
        const appointments = await Appointments.findAll({
            where: filter,
            limit: parseInt(limit),
            offset: (page - 1) * limit,
            order: [['id', 'DESC']],
            include: [
                { model: Users, attributes: ['id', 'name', 'email', 'phone'], include: [{ model: Files }] },
                {
                    model: Doctors,
                    attributes: { exclude: ['access_token', 'otp_id', 'refresh_token'] },
                    include: [
                        { model: Files, as: 'profile_image' },
                        { model: Specialization }
                    ]
                }
            ]
        });

        // Full filtered dataset (unpaginated) for static categorization
        const allAppointments = await Appointments.findAll({
            where: filter,
            order: [['appointment_date', 'DESC'], ['appointment_time', 'DESC']],
            include: [
                { model: Users, attributes: ['id', 'name', 'email', 'phone'], include: [{ model: Files }] },
                {
                    model: Doctors,
                    attributes: { exclude: ['access_token', 'otp_id', 'refresh_token'] },
                    include: [
                        { model: Files, as: 'profile_image' },
                        { model: Specialization }
                    ]
                }
            ]
        });

        // Map S3 URLs for doctor profile images
        const mapDoctorImages = async (apptList) =>
            Promise.all(
                apptList.map(async appt => {
                    const doctorData = { ...appt.Doctor?.dataValues };
                    const profileImage = appt.Doctor?.profile_image;

                    if (profileImage?.files_url) {
                        doctorData.profile_image_url = await FileFunctions.getFromS3(
                            profileImage.files_url
                        );
                        doctorData.profile_image = {
                            ...profileImage.dataValues || profileImage,
                            files_url: doctorData.profile_image_url
                        };
                    } else {
                        doctorData.profile_image_url = null;
                    }

                    return {
                        ...appt.dataValues,
                        Doctor: doctorData
                    };
                })
            );

        const appointmentsWithImages = await mapDoctorImages(appointments);
        const allAppointmentsWithImages = await mapDoctorImages(allAppointments);

        // Paid -> Refund progress so the money state reads at a glance.
        appointmentsWithImages.forEach(appt => applyPaymentState(appt));
        allAppointmentsWithImages.forEach(appt => applyPaymentState(appt));

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const categorized = {
            all: [],
            upcoming: [],
            completed: [],
            cancelled: [],
            pending: [],
            approved: []
        };

        allAppointmentsWithImages.forEach(appt => {
            categorized.all.push(appt);

            const apptDate = new Date(appt.appointment_date);
            const apptStatus = appt.status?.toLowerCase();

            switch (apptStatus) {
                case 'completed':
                    categorized.completed.push(appt);
                    break;
                case 'cancelled':
                    categorized.cancelled.push(appt);
                    break;
                case 'pending':
                    categorized.pending.push(appt);
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
                case 'approved':
                    categorized.approved.push(appt);
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
                default:
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
            }
        });

        return res.response({
            success: true,
            message: 'Appointments fetched and categorized successfully',
            data: {
                paginated: appointmentsWithImages,
                total: total_count,
                page: parseInt(page),
                limit: parseInt(limit),
                categorized
            }
        }).code(200);

    } catch (error) {
        console.error(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(500);
    }
};

const getRtcToken = async (req, h) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const appointmentId = req.params.id;
        const userId = session_user.doctor_id || session_user.user_id; // Use doctor_id for doctors, user_id for patients

        const appointment = await Appointments.findByPk(appointmentId);
        if (!appointment) throw new Error('Appointment not found');
        if (appointment.status !== 'approved') throw new Error('Appointment not approved');

        if (![appointment.doctor_id, appointment.patient_id].includes(userId)) {
            throw new Error('Unauthorized access');
        }

        const channelName = `appointment_${appointmentId}`;
        const token = AgoraFunctions.generateRtcToken(channelName, userId);

        return h.response({
            success: true,
            token,
            channelName,
            uid: userId,
            consultation_mode: appointment.consultation_mode
        });

    } catch (err) {
        console.error(err);
        return h.response({
            success: false,
            message: err.message || 'Something went wrong'
        });
    }
};

const getUserAppointments = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const user_id = session_user.user_id;

        const user_count = await Appointments.count({ where: { patient_id: user_id } });

        const appointments = await Appointments.findAll({
            where: { patient_id: user_id },
            include: [
                {
                    model: Doctors,
                    attributes: { exclude: ['access_token', 'refresh_token'] },
                    include: [{ model: Files, as: 'profile_image' }, { model: Specialization }]
                }
            ],
            order: [['appointment_date', 'ASC'], ['appointment_time', 'ASC']],
        });

        // Map S3 URLs for doctor profile images
        const appointmentsWithImages = await Promise.all(
            appointments.map(async appt => {
                const doctorData = { ...appt.Doctor?.dataValues };
                const profileImage = appt.Doctor?.profile_image;

                if (profileImage?.files_url) {
                    doctorData.profile_image_url = await FileFunctions.getFromS3(
                        profileImage.files_url
                    );
                    doctorData.profile_image = {
                        ...profileImage.dataValues || profileImage,
                        files_url: doctorData.profile_image_url
                    };
                } else {
                    doctorData.profile_image_url = null;
                }

                return {
                    ...appt.dataValues,
                    Doctor: doctorData
                };
            })
        );

        const today = new Date();
        today.setHours(0, 0, 0, 0);

        // Categorize appointments
        appointmentsWithImages.forEach(appt => applyPaymentState(appt));
        const categorized = {
            all: [],
            upcoming: [],
            completed: [],
            cancelled: [],
            pending: [],
            approved: []
        };

        appointmentsWithImages.forEach(appt => {
            categorized.all.push(appt);

            const apptDate = new Date(appt.appointment_date);
            const apptStatus = appt.status?.toLowerCase();

            switch (apptStatus) {
                case 'completed':
                    categorized.completed.push(appt);
                    break;
                case 'cancelled':
                    categorized.cancelled.push(appt);
                    break;
                case 'pending':
                    categorized.pending.push(appt);
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
                case 'approved':
                    categorized.approved.push(appt);
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
                default:
                    if (apptDate >= today) categorized.upcoming.push(appt);
                    break;
            }
        });

        return res.response({
            success: true,
            message: 'Appointments fetched and categorized successfully',
            data: {
                paginated: appointmentsWithImages,
                total: user_count,
                categorized
            }
        }).code(200);

    } catch (error) {
        console.error(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong'
        }).code(500);
    }
};

const checkDoctorAvailability = async (req, res) => {
    try {
        // 1️⃣  Auth / session
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        // 2️⃣  Validate payload
        const { doctor_id, appointment_date, appointment_time } = req.payload;
        if (!doctor_id || !appointment_date || !appointment_time) {
            throw new Error('doctor_id, appointment_date and appointment_time are required');
        }
        if (new Date(normalizeDate(appointment_date)) < new Date(normalizeDate(new Date().toISOString()))) {
            throw new Error('Booking for past date is not allowed');
        }

        // 3️⃣  Look‑ups
        const user = await Users.findByPk(session_user.user_id);
        const doctor = await Doctors.findByPk(doctor_id, { raw: true });
        if (!user || !doctor) throw new Error('Invalid user or doctor');
        if (doctor.status === false || doctor.verified === false) throw new Error('Doctor is not available');

        // 4️⃣ Day / time translation
        const appointmentDate = parseAnyDate(appointment_date);
        const appointmentDay = appointmentDate.toLocaleDateString('en-IN', { weekday: 'long' });

        // 5️⃣  Doctor's weekly availability
        const availability = await Doctorsavailability.findOne({
            where: { doctor_id, day: appointmentDay }
        });
        if (!availability) throw new Error('Doctor is not available on this day');

        // Convert all to 24h for proper comparison
        const req24 = to24Hour(appointment_time);
        const start24 = to24Hour(availability.start_time);
        const end24 = to24Hour(availability.end_time);

        if (req24 < start24 || req24 >= end24) throw new Error(`Doctor is available from ${availability.start_time} to ${availability.end_time}. Please select a time within this window.`);

        // 6️⃣  Collision check
        const existing = await Appointments.findOne({
            where: { doctor_id, appointment_date: { [Op.like]: `${normalizeDate(appointment_date)}%` }, appointment_time, status: { [Op.in]: ACTIVE_STATUSES } }
        });
        if (existing) throw new Error('Slot already booked');

        // ✅  All good – return success
        return res.response({
            success: true,
            message: 'Doctor is available for this slot'
        });

    } catch (err) {
        console.log(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

const getDoctorAvailableTimeSlots = async (req, res) => {
    try {
        // 1️⃣ Auth
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        // 2️⃣ Payload validation
        const { doctor_id, appointment_date } = req.payload;
        if (!doctor_id || !appointment_date) {
            throw new Error('doctor_id and appointment_date are required');
        }

        // 3️⃣ Parse date safely
        const appointmentDate = parseAnyDate(appointment_date);
        const normalizedDate = normalizeDate(appointment_date);
        const todayNormalized = normalizeDate(new Date().toISOString());

        if (normalizedDate < todayNormalized) {
            throw new Error('Past date not allowed');
        }

        // 4️⃣ Lookups
        const user = await Users.findByPk(session_user.user_id);
        if (session_user.role != 'ADMIN' && !user) throw new Error('Invalid user')
        const doctor = await Doctors.findByPk(doctor_id, { raw: true });
        if (!doctor) throw new Error('Invalid doctor');
        if (doctor.status === false || doctor.verified === false) throw new Error('Doctor is not available');

        // 5️⃣ Translate weekday
        const appointmentDay = appointmentDate.toLocaleDateString('en-IN', { weekday: 'long' });

        // 6️⃣ Get doctor availability
        const availability_list = await Doctorsavailability.findAll({
            where: { doctor_id, day: appointmentDay },
            raw: true
        });

        if (!availability_list.length) throw new Error('Doctor is not available on this day');


        // 7️⃣ Convert time string to date
        const timeToDate = (timeStr) => {
            const [time, modifier] = timeStr.split(' ');
            let [hours, minutes] = time.split(':').map(Number);
            if (modifier === 'PM' && hours !== 12) hours += 12;
            if (modifier === 'AM' && hours === 12) hours = 0;
            const date = new Date(appointmentDate);
            date.setHours(hours);
            date.setMinutes(minutes);
            date.setSeconds(0);
            return date;
        };

        const formatAMPM = (date) => {
            let hours = date.getHours();
            const minutes = date.getMinutes();
            const ampm = hours >= 12 ? 'PM' : 'AM';
            hours = hours % 12 || 12;
            const paddedMinutes = minutes.toString().padStart(2, '0');
            return `${hours}:${paddedMinutes} ${ampm}`;
        };



        // 8️⃣ Preload all booked appointments
        const allAppointments = await Appointments.findAll({
            where: {
                doctor_id,
                appointment_date: { [Op.like]: `${normalizeDate(appointment_date)}%` },
                status: { [Op.in]: ACTIVE_STATUSES }
            },
            raw: true
        });
        const bookedTimes = new Set(allAppointments.map(a => a.appointment_time));

        // 9️⃣ Generate slots
        const slots = []
        const getDayAvailability = (availabilities, day) => {
            const daySlots = availabilities.filter(
                item => item.day.toLowerCase() === day.toLowerCase()
            );

            if (!daySlots.length) {
                return null;
            }

            const sortedStartTimes = daySlots
                .map(item => item.start_time)
                .sort();

            const sortedEndTimes = daySlots
                .map(item => item.end_time)
                .sort();

            return {
                day,
                start_time: sortedStartTimes[0],
                end_time: sortedEndTimes[sortedEndTimes.length - 1]
            };
        };
        const {
            start_time,
            end_time
        } = getDayAvailability(
            availability_list,
            appointmentDay
        );


        availability_list.forEach(availability => {
            const startTimeStr = availability.start_time;
            const endTimeStr = availability.end_time;
            const start = timeToDate(startTimeStr);
            let current = new Date(start);
            const end = timeToDate(endTimeStr);
            while (current < end) {
                const next = new Date(current.getTime() + 30 * 60000);
                const slotStart = formatAMPM(current);
                const slotEnd = formatAMPM(next);

                slots.push({
                    start: slotStart,
                    end: slotEnd,
                    is_available: !bookedTimes.has(slotStart)
                });

                current = next;
            }
        })

        // 🔟 Final response
        return res.response({
            success: true,
            date: normalizeDate(appointment_date),
            day: appointmentDay,
            start_time: start_time,
            end_time: end_time,
            slots
        });

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

const getTodaysAppointmentsDoctor = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');

        const doctor = await Doctors.findOne({ where: { id: session_user.doctor_id }, raw: true });
        if (!doctor) throw new Error('Invalid doctor');

        // Get today's date as normalized string (YYYY-MM-DD)
        const todayStr = normalizeDate(new Date().toISOString());

        const appointment = await Appointments.findAll({
            where: {
                doctor_id: doctor.id,
                appointment_date: { [Op.like]: `${todayStr}%` }
            },
            include: [
                {
                    model: Users,
                    attributes: { exclude: ['access_token', 'refresh_token', 'otp_id'] },
                    include: [{ model: Files }]
                }
            ],
            order: [['appointment_time', 'ASC']]
        });

        // Map user profile images to S3 URLs
        const appointments = await Promise.all(
            appointment.map(async appt => {
                const userData = { ...(appt.user?.dataValues || {}) };

                if (userData.file?.files_url) {
                    userData.profile_image_url = await FileFunctions.getFromS3(userData.file.files_url);
                } else {
                    userData.profile_image_url = null;
                }

                return {
                    ...appt.dataValues,
                    user: userData
                };
            })
        );

        appointments.forEach(appt => applyPaymentState(appt));

        return res.response({
            success: true,
            message: 'Appointments fetched successfully',
            data: appointments
        }).code(200);

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};



const adminCheckDoctorSlot = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user || session_user.role !== 'ADMIN') throw new Error('Unauthorized access');

        const { doctor_id, appointment_date, appointment_time } = req.payload;
        if (!doctor_id || !appointment_date || !appointment_time)
            throw new Error('doctor_id, appointment_date and appointment_time are required');

        const normalizedDate = normalizeDate(appointment_date);
        const todayNormalized = normalizeDate(new Date().toISOString());
        if (normalizedDate < todayNormalized)
            throw new Error('Booking for past date is not allowed');

        const doctor = await Doctors.findByPk(doctor_id);
        if (!doctor) throw new Error('Invalid doctor');

        // Convert date to day of week using parseAnyDate
        const appointmentDay = parseAnyDate(appointment_date).toLocaleDateString('en-IN', { weekday: 'long' });

        const availability = await Doctorsavailability.findOne({ where: { doctor_id, day: appointmentDay } });
        if (!availability) throw new Error('Doctor is not available on this day');

        // Convert all to 24h for proper comparison
        const req24 = to24Hour(appointment_time);
        const start24 = to24Hour(availability.start_time);
        const end24 = to24Hour(availability.end_time);

        if (req24 < start24 || req24 >= end24) throw new Error(`Doctor is available from ${availability.start_time} to ${availability.end_time}. Please select a time within this window.`);

        // Check if booked
        const booked = await Appointments.findOne({ where: { doctor_id, appointment_date: { [Op.like]: `${normalizedDate}%` }, appointment_time, status: { [Op.in]: ACTIVE_STATUSES } } });
        if (booked) throw new Error('Slot already booked');

        return res.response({
            success: true,
            message: 'Doctor is available for this slot'
        }).code(200);

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

const adminGetDoctorAvailableSlots = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user || session_user.role !== 'ADMIN') throw new Error('Unauthorized access');

        const { doctor_id, appointment_date } = req.payload;
        if (!doctor_id || !appointment_date)
            throw new Error('doctor_id and appointment_date are required');

        const doctor = await Doctors.findByPk(doctor_id);
        if (!doctor) throw new Error('Invalid doctor');

        const dateObj = parseAnyDate(appointment_date);
        const normalizedDate = normalizeDate(appointment_date);
        const todayNormalized = normalizeDate(new Date().toISOString());
        if (normalizedDate < todayNormalized) throw new Error('Past date not allowed');

        const day = dateObj.toLocaleDateString('en-IN', { weekday: 'long' });

        const availability = await Doctorsavailability.findOne({ where: { doctor_id, day } });
        if (!availability) throw new Error('Doctor is not available on this day');

        // Convert time to date object
        const toDate = (timeStr) => {
            const [time, mod] = timeStr.split(' ');
            let [h, m] = time.split(':').map(Number);
            if (mod === 'PM' && h !== 12) h += 12;
            if (mod === 'AM' && h === 12) h = 0;
            const d = new Date(dateObj);
            d.setHours(h, m, 0, 0);
            return d;
        };

        const start = toDate(availability.start_time);
        const end = toDate(availability.end_time);

        // Booked slots
        const booked = await Appointments.findAll({
            where: { doctor_id, appointment_date: { [Op.like]: `${normalizeDate(appointment_date)}%` }, status: { [Op.in]: ACTIVE_STATUSES } },
            raw: true
        });
        const bookedTimes = new Set(booked.map(b => b.appointment_time));

        // Generate slots
        const slots = [];
        let current = new Date(start);
        while (current < end) {
            const next = new Date(current.getTime() + 30 * 60000);
            const startStr = current.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
            const endStr = next.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
            const formattedStart = startStr.replace(' ', ' '); // remove weird spacing

            slots.push({
                start: formattedStart,
                end: endStr.replace(' ', ' '),
                is_available: !bookedTimes.has(formattedStart)
            });

            current = next;
        }

        return res.response({
            success: true,
            date: appointment_date,
            day,
            start_time: availability.start_time,
            end_time: availability.end_time,
            slots
        }).code(200);

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

const adminGetTodaysAppointments = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user || session_user.role !== 'ADMIN') throw new Error('Unauthorized access');

        const { doctor_id } = req.params;
        if (!doctor_id) throw new Error('doctor_id is required');

        const doctor = await Doctors.findByPk(doctor_id);
        if (!doctor) throw new Error('Invalid doctor');

        const today = new Date();
        const formattedToday = normalizeDate(today.toISOString());

        const appointments = await Appointments.findAll({
            where: { doctor_id, appointment_date: { [Op.like]: `${formattedToday}%` } },
            include: [
                {
                    model: Users,
                    attributes: { exclude: ['access_token', 'refresh_token', 'otp_id'] },
                    include: [{ model: Files }]
                }
            ]
        });

        return res.response({
            success: true,
            message: 'Today’s appointments fetched successfully',
            data: attachRefundStats(appointments)
        }).code(200);

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

// doctor create appointment and generate payment link in razorpay
const adminCreateAppointmentWithPaymentLink = async (req, res) => {
    try {
        const session_user = req.headers.user;

        // 1️⃣ Admin authentication
        if (!session_user || session_user.role !== 'ADMIN')
            throw new Error('Unauthorized access');

        const {
            doctor_id,
            patient_id,
            appointment_date,
            appointment_time,
            reason,
            consultation_modes
        } = req.payload;

        // 2️⃣ Validate doctor & patient
        const doctor = await Doctors.findOne({
            where: { id: Number(doctor_id) }
        });
        const patient = await Users.findOne({
            where: { id: Number(patient_id) }
        });
        if (!doctor || !patient) throw new Error('Invalid doctor or patient');

        // 3️⃣ Check if appointment date is valid (future date)
        const appointmentDateObj = parseAnyDate(appointment_date);
        const normalizedDate = normalizeDate(appointment_date);
        const todayNormalized = normalizeDate(new Date().toISOString());
        if (normalizedDate < todayNormalized) throw new Error('Cannot book appointment in the past');

        // 4️⃣ Check if slot is already booked
        const existing = await Appointments.findOne({
            where: { doctor_id, appointment_date: { [Op.like]: `${normalizedDate}%` }, appointment_time, status: { [Op.in]: ACTIVE_STATUSES } }
        });
        if (existing) throw new Error('Slot already booked for this time');

        // 5️⃣ Check doctor availability for that day
        const appointmentDay = appointmentDateObj.toLocaleDateString('en-IN', { weekday: 'long' });
        console.log(appointmentDay);
        const availability = await Doctorsavailability.findOne({
            where: { doctor_id, day: appointmentDay }
        });
        console.log(availability);
        if (!availability) throw new Error('Doctor is not available on this day');

        // 6️⃣ Check if requested time is within doctor's available time
        const req24 = to24Hour(appointment_time);
        const start24 = to24Hour(availability.start_time);
        const end24 = to24Hour(availability.end_time);

        if (req24 < start24 || req24 >= end24) throw new Error(`Doctor is available from ${availability.start_time} to ${availability.end_time}. Please select a time within this window.`);

        // 7️⃣ Always use doctor's consultation_fee from DB (never from frontend - it may be in paise)
        const amount = doctor.consultation_fee || 500;
        const appointment = await Appointments.create({
            doctor_id,
            patient_id,
            appointment_date: normalizeDate(appointment_date),
            appointment_time,
            reason,
            status: 'pending',          // pending until payment
            payment_id: null,
            order_id: null,
            payment_signature: null,
            payment_status: 'pending',
            consultation_fee: amount,
            consultation_modes
        });
        console.log('Appointment created with ID:', {
            amount: amount * 100, // in paise
            currency: 'INR',
            accept_partial: false,
            description: `Consultation with Dr. ${doctor.name} on ${appointment_date} at ${appointment_time}`,
            customer: {
                name: patient.name,
                email: patient.email,
                contact: patient.phone
            },
            notify: { sms: true, email: true },
            reminder_enable: true,
            callback_url: `${process.env.SERVICE_URL}/appointment/${appointment.id}/callback`,
            callback_method: 'get'
        });
        const paymentLink = await razorpay.paymentLink.create({
            amount: amount * 100, // in paise
            currency: 'INR',
            accept_partial: false,
            description: `Consultation with Dr. ${doctor.name} on ${appointment_date} at ${appointment_time}`,
            customer: {
                name: patient.name,
                email: patient.email,
                contact: patient.phone
            },
            notify: { sms: true, email: true },
            reminder_enable: true,
            callback_url: `${process.env.SERVICE_URL}/appointment/${appointment.id}/callback`,
            callback_method: 'get'
        });
        appointment.order_id = paymentLink.id;
        await appointment.save();

        // Notify patient — payment is still pending at this point, so do not
        // claim the appointment is "Booked/Confirmed" yet.
        NotificationHelper.sendToUser(appointment.patient_id,
            'Appointment Initiated',
            `Your appointment with Dr. ${doctor.name} on ${appointment_date} at ${appointment_time} has been created. Complete payment to confirm.`,
            { appointment_id: appointment.id }
        );

        // Notify doctor
        NotificationHelper.sendToDoctor(doctor_id,
            'New Appointment',
            `New appointment booked by ${patient.name} on ${appointment_date} at ${appointment_time}.`,
            { appointment_id: appointment.id }
        );

        GoogleCalendarHelper.createCalendarEvent(appointment, doctor, patient).catch(e =>
            console.error('Google Calendar event creation failed (non-blocking):', e.message)
        );

        // 9️⃣ Return appointment + payment link
        return res.response({
            success: true,
            message: 'Appointment created successfully. Share the payment link with the user.',
            data: {
                appointment,
                payment_link: paymentLink.short_url
            }
        }).code(200);

    } catch (err) {
        console.error(err);
        return res.response({
            success: false,
            message: err.message || 'Something went wrong'
        }).code(200);
    }
};

const escapeHtml = (value) => {
    if (value === null || value === undefined) {
        return '';
    }

    return String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
};


const formatDate = (date) => {
    if (!date) return '-';

    return new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric'
    }).format(new Date(date));
};


const formatDateTime = (date) => {
    if (!date) return '-';

    return new Intl.DateTimeFormat('en-IN', {
        day: '2-digit',
        month: 'long',
        year: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata'
    }).format(new Date(date));
};


const formatDayDate = (date) => {
    if (!date) return '-';

    return new Intl.DateTimeFormat('en-IN', {
        weekday: 'long',
        day: '2-digit',
        month: 'long',
        year: 'numeric'
    }).format(new Date(`${date}T00:00:00`));
};


const paymentResultHtml = ({
    success,
    title,
    message,
    appointment = {},
    payment = {}
}) => {

    const appointmentDate =
        formatDayDate(appointment.date);

    const paymentDate =
        formatDateTime(payment.date);

    const consultationMode =
        appointment.consultationMode || 'Online';

    const fee =
        Number(payment.amount || appointment.consultationFee || 0)
            .toFixed(2);

    const status =
        appointment.status || 'pending';

    const paymentStatus =
        appointment.paymentStatus || 'paid';

    const safeAppointmentId =
        escapeHtml(appointment.id);

    const safePaymentId =
        escapeHtml(payment.paymentId);

    const safeOrderId =
        escapeHtml(payment.orderId);

    const safeAppointmentDate =
        escapeHtml(formatDate(appointment.date));

    const safeAppointmentDay =
        escapeHtml(appointmentDate);

    const safeAppointmentTime =
        escapeHtml(appointment.time);

    const safePaymentDate =
        escapeHtml(paymentDate);

    const safeConsultationMode =
        escapeHtml(consultationMode);

    const safeStatus =
        escapeHtml(status);

    const safeTitle =
        escapeHtml(title);

    const safeMessage =
        escapeHtml(message);

    return `
<!DOCTYPE html>
<html lang="en">

<head>

    <meta charset="UTF-8">

    <meta
        name="viewport"
        content="width=device-width, initial-scale=1.0"
    >

    <title>
        ${safeTitle} | Velvet Care
    </title>

    <style>

        :root {
            --primary: #7c3aed;
            --primary-dark: #5b21b6;
            --primary-light: #ede9fe;

            --success: #16a34a;
            --success-light: #dcfce7;

            --danger: #dc2626;
            --danger-light: #fee2e2;

            --text-primary: #1f2937;
            --text-secondary: #6b7280;

            --border: #e5e7eb;
            --background: #f8fafc;
            --white: #ffffff;
        }

        * {
            margin: 0;
            padding: 0;
            box-sizing: border-box;
        }

        body {
            font-family:
                Inter,
                -apple-system,
                BlinkMacSystemFont,
                "Segoe UI",
                Roboto,
                Helvetica,
                Arial,
                sans-serif;

            background:
                radial-gradient(
                    circle at 50% -10%,
                    rgba(124, 58, 237, .10),
                    transparent 40%
                ),
                var(--background);

            color: var(--text-primary);

            min-height: 100vh;

            display: flex;
            align-items: center;
            justify-content: center;

            padding: 30px 16px;
        }

        .page {
            width: 100%;
            max-width: 720px;
        }

        .card {
            background: var(--white);

            border: 1px solid var(--border);

            border-radius: 24px;

            box-shadow:
                0 20px 60px rgba(15, 23, 42, .08),
                0 4px 12px rgba(15, 23, 42, .03);

            overflow: hidden;
        }

        .header {
            padding: 40px 35px 28px;

            text-align: center;
        }

        .logo {
            font-size: 22px;

            font-weight: 800;

            color: var(--primary);

            margin-bottom: 28px;
        }

        .success-icon {
            width: 78px;
            height: 78px;

            margin: 0 auto 20px;

            border-radius: 50%;

            background: ${success
            ? 'var(--success-light)'
            : 'var(--danger-light)'
        };

            display: flex;

            align-items: center;
            justify-content: center;
        }

        .success-icon span {
            font-size: 38px;

            color: ${success
            ? 'var(--success)'
            : 'var(--danger)'
        };
        }

        h1 {
            font-size: 29px;

            letter-spacing: -.7px;

            margin-bottom: 10px;
        }

        .subtitle {
            color: var(--text-secondary);

            font-size: 14px;

            line-height: 1.6;

            max-width: 500px;

            margin: auto;
        }

        .payment-banner {
            margin: 0 35px;

            padding: 17px 20px;

            border-radius: 14px;

            background: #f5f3ff;

            border: 1px solid #ddd6fe;

            display: flex;

            justify-content: space-between;

            align-items: center;

            gap: 15px;
        }

        .payment-label {
            color: var(--text-secondary);

            font-size: 12px;

            margin-bottom: 4px;
        }

        .payment-status {
            color: var(--primary-dark);

            font-weight: 700;

            font-size: 14px;
        }

        .amount {
            color: var(--primary-dark);

            font-weight: 800;

            font-size: 19px;
        }

        .content {
            padding: 30px 35px 35px;
        }

        .section-title {
            font-size: 16px;

            font-weight: 700;

            margin-bottom: 15px;
        }

        .appointment {
            border: 1px solid var(--border);

            border-radius: 16px;

            overflow: hidden;
        }

        .appointment-header {
            padding: 16px 18px;

            background: #fafafa;

            border-bottom: 1px solid var(--border);

            display: flex;

            justify-content: space-between;

            align-items: center;
        }

        .appointment-id {
            font-size: 14px;

            font-weight: 700;
        }

        .badge {
            padding: 5px 10px;

            border-radius: 999px;

            background: #fff7ed;

            color: #c2410c;

            font-size: 10px;

            font-weight: 700;

            text-transform: uppercase;
        }

        .details {
            display: grid;

            grid-template-columns: 1fr 1fr;
        }

        .detail {
            padding: 17px;

            border-bottom: 1px solid var(--border);
        }

        .detail:nth-child(odd) {
            border-right: 1px solid var(--border);
        }

        .detail:nth-last-child(-n + 2) {
            border-bottom: 0;
        }

        .label {
            color: var(--text-secondary);

            font-size: 11px;

            margin-bottom: 6px;
        }

        .value {
            font-size: 14px;

            font-weight: 650;
        }

        .highlight {
            margin-top: 22px;

            padding: 18px;

            border-radius: 14px;

            background:
                linear-gradient(
                    135deg,
                    #f5f3ff,
                    #faf5ff
                );

            border: 1px solid #e9d5ff;
        }

        .highlight-label {
            color: var(--primary);

            font-size: 11px;

            font-weight: 700;

            text-transform: uppercase;

            letter-spacing: .5px;

            margin-bottom: 6px;
        }

        .highlight-date {
            color: var(--primary-dark);

            font-size: 18px;

            font-weight: 800;
        }

        .highlight-time {
            color: var(--text-secondary);

            font-size: 13px;

            margin-top: 5px;
        }

        .payment-section {
            margin-top: 28px;
        }

        .payment-details {
            border: 1px solid var(--border);

            border-radius: 14px;

            overflow: hidden;
        }

        .payment-row {
            display: flex;

            justify-content: space-between;

            align-items: center;

            gap: 20px;

            padding: 14px 17px;

            border-bottom: 1px solid var(--border);
        }

        .payment-row:last-child {
            border-bottom: 0;
        }

        .payment-row-label {
            color: var(--text-secondary);

            font-size: 12px;
        }

        .payment-row-value {
            font-size: 12px;

            font-weight: 600;

            text-align: right;

            word-break: break-all;
        }

        .footer {
            text-align: center;

            color: #9ca3af;

            font-size: 11px;

            line-height: 1.6;

            padding: 0 35px 28px;
        }

        @media(max-width: 600px) {

            body {
                padding: 15px 10px;
            }

            .header {
                padding: 30px 20px 25px;
            }

            .payment-banner {
                margin: 0 20px;
            }

            .content {
                padding: 25px 20px 30px;
            }

            .details {
                grid-template-columns: 1fr;
            }

            .detail:nth-child(odd) {
                border-right: 0;
            }

            .detail {
                border-bottom: 1px solid var(--border) !important;
            }

            .detail:last-child {
                border-bottom: 0 !important;
            }

            .payment-row {
                align-items: flex-start;

                flex-direction: column;

                gap: 5px;
            }

            .payment-row-value {
                text-align: left;
            }

            h1 {
                font-size: 25px;
            }

        }

    </style>

</head>

<body>

    <main class="page">

        <div class="card">

            <header class="header">

                <div class="logo">
                    Velvet Care
                </div>

                <div class="success-icon">

                    <span>
                        ${success ? '✓' : '×'}
                    </span>

                </div>

                <h1>
                    ${safeTitle}
                </h1>

                <p class="subtitle">
                    ${safeMessage}
                </p>

            </header>


            ${success
            ? `
            <div class="payment-banner">

                <div>

                    <div class="payment-label">
                        Payment Status
                    </div>

                    <div class="payment-status">
                        Paid Successfully
                    </div>

                </div>

                <div class="amount">
                    ₹${escapeHtml(fee)}
                </div>

            </div>
            `
            : ''
        }


            ${success
            ? `
            <section class="content">

                <h2 class="section-title">
                    Appointment Details
                </h2>


                <div class="appointment">

                    <div class="appointment-header">

                        <div class="appointment-id">
                            Appointment #${safeAppointmentId}
                        </div>

                        <div class="badge">
                            ${safeStatus}
                        </div>

                    </div>


                    <div class="details">

                        <div class="detail">

                            <div class="label">
                                Appointment Date
                            </div>

                            <div class="value">
                                ${safeAppointmentDate}
                            </div>

                        </div>


                        <div class="detail">

                            <div class="label">
                                Appointment Time
                            </div>

                            <div class="value">
                                ${safeAppointmentTime}
                            </div>

                        </div>


                        <div class="detail">

                            <div class="label">
                                Consultation Mode
                            </div>

                            <div class="value">
                                ${safeConsultationMode}
                            </div>

                        </div>


                        <div class="detail">

                            <div class="label">
                                Consultation Fee
                            </div>

                            <div class="value">
                                ₹${escapeHtml(fee)}
                            </div>

                        </div>

                    </div>

                </div>


                <div class="highlight">

                    <div class="highlight-label">
                        Your Appointment
                    </div>

                    <div class="highlight-date">
                        ${safeAppointmentDay}
                    </div>

                    <div class="highlight-time">
                        ${safeAppointmentTime}
                        ·
                        ${safeConsultationMode}
                    </div>

                </div>


                <div class="payment-section">

                    <h2 class="section-title">
                        Payment Information
                    </h2>


                    <div class="payment-details">

                        <div class="payment-row">

                            <span class="payment-row-label">
                                Payment Date
                            </span>

                            <span class="payment-row-value">
                                ${safePaymentDate}
                            </span>

                        </div>


                        <div class="payment-row">

                            <span class="payment-row-label">
                                Payment ID
                            </span>

                            <span class="payment-row-value">
                                ${safePaymentId}
                            </span>

                        </div>


                        <div class="payment-row">

                            <span class="payment-row-label">
                                Order ID
                            </span>

                            <span class="payment-row-value">
                                ${safeOrderId}
                            </span>

                        </div>


                        <div class="payment-row">

                            <span class="payment-row-label">
                                Payment Status
                            </span>

                            <span class="payment-row-value">
                                ${escapeHtml(paymentStatus)}
                            </span>

                        </div>

                    </div>

                </div>

            </section>
            `
            : ''
        }


            <footer class="footer">

                ${success
            ? `
                    Your payment confirmation has been recorded
                    successfully. Please keep your Payment ID
                    for future reference.
                    `
            : `
                    Please contact Velvet Care support if
                    you believe this is an error.
                    `
        }

            </footer>

        </div>

    </main>

</body>

</html>
`;
};

const callbackPayment = async (req, res) => {
    try {
        const { id } = req.params;
        const {
            razorpay_payment_id,
            razorpay_payment_link_id,
            razorpay_signature
        } = req.query;

        const appointment = await Appointments.findOne({
            where: { id }
        });
        if (!appointment) throw new Error('Appointment not found');

        await appointment.update({
            payment_id: razorpay_payment_id,
            order_id: razorpay_payment_link_id,
            payment_signature: razorpay_signature,
            payment_status: 'paid',
            status: 'pending'
        }, {
            where: { id }
        });

        // Notify patient
        NotificationHelper.sendToUser(appointment.patient_id,
            'Payment Confirmed',
            `Your payment for appointment #${appointment.id} has been confirmed.`,
            { appointment_id: appointment.id, payment_id: razorpay_payment_id }
        );

        const patient = await Users.findByPk(appointment.patient_id);
        const doctor = await Doctors.findOne({ where: { id: appointment.doctor_id }, raw: true });
        if (doctor && patient) {
            GoogleCalendarHelper.createCalendarEvent(appointment, doctor, patient).catch(e =>
                console.error('Google Calendar event creation failed (non-blocking):', e.message)
            );
        }

        const paymentDate = appointment.updatedAt || new Date();

        const html = paymentResultHtml({
            success: true,
            title: 'Payment Successful',
            message:
                'Your payment has been successfully processed and your appointment has been updated.',

            appointment: {
                id: appointment.id,
                date: appointment.appointment_date,
                time: appointment.appointment_time,
                status: appointment.status,
                paymentStatus: appointment.payment_status,
                consultationMode: appointment.consultation_modes,
                consultationFee: appointment.consultation_fee
            },

            payment: {
                paymentId: razorpay_payment_id,
                orderId: razorpay_payment_link_id,
                amount: appointment.consultation_fee,
                date: paymentDate
            }
        });

        return res
            .response(html)
            .type('text/html')
            .code(200);


    } catch (err) {
        console.error(err);
        return res
            .response(
                paymentResultHtml({
                    success: false,
                    title: 'Payment Processing Failed',
                    message:
                        err.message ||
                        'Something went wrong while processing your payment.'
                })
            )
            .type('text/html')
            .code(500);
    }
}

module.exports = {
    precheckAndCreateOrder,
    confirmAppointment,
    cancelAppointmentByUser,
    getadminAppointments,
    getDoctorAppointments,
    doctoreject,
    DoctorApproval,
    getRtcToken,
    getUserAppointments,
    checkDoctorAvailability,
    getDoctorAvailableTimeSlots,
    getTodaysAppointmentsDoctor,
    UpdateAppointmentStatus,
    adminGetTodaysAppointments,
    adminCheckDoctorSlot,
    adminCreateAppointmentWithPaymentLink,
    adminGetDoctorAvailableSlots,
    callbackPayment,
    updateAppointmentDateTime

}


// ek Api  ampount  with order id and send to frontend
// when we boojk payment will hit book appoibntnewewnt apio and payumnent id save