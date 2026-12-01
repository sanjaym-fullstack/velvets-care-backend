
const fs = require('fs')
const {
    Op
} = require('sequelize')
const {
    FileFunctions, JWTFunctions
} = require('../helpers')

const {
    Clinics,
    Clinicdoctors,
    Clinicimages,
    Doctors,
    Otps,
    Files
} = require('../models')

const createClinic = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) {
            throw new Error('Session expired');
        }
        const {
            name,
            address,
            street,
            floor_number,
            area,
            city,
            state,
            country,
            pincode,
            landmark,
            phone,
            email,
            profile_image,
            description
        } = req.payload

        const uploadedImage = await FileFunctions.uploadToS3(profile_image.filename, 'uploads/clinic_images', fs.readFileSync(profile_image.path))
        const uploaded_files = await Files.create({
            files_url: uploadedImage.key,
            extension: uploadedImage.key.split('.').pop(),
            original_name: uploadedImage.key,
            size: fs.statSync(profile_image.path).size
        })

        const clinic = await Clinics.create({
            name,
            address,
            street,
            floor_number,
            area,
            city,
            state,
            country,
            pincode,
            landmark,
            phone,
            email,
            profile_image_id: uploaded_files.id,
            description
        })

        const imageUrl = await FileFunctions.getFromS3(uploaded_files.files_url);

        return res.response({
            success: true,
            message: 'Clinic created successfully',
            data: {
                ...clinic.toJSON(),
                profile_image: imageUrl
            }
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}

const getDoctorClinics = async (doctor_id) => {
    const links = await Clinicdoctors.findAll({
        where: { doctor_id },
        attributes: ['clinic_id'],
        raw: true
    });
    const clinic_ids = [...new Set(links.map(link => link.clinic_id))];
    if (!clinic_ids.length) return [];

    const clinics = await Clinics.findAll({
        where: { id: { [Op.in]: clinic_ids } },
        order: [['id', 'DESC']],
        raw: true
    });
    if (!clinics.length) return [];

    const imageRows = await Clinicimages.findAll({
        where: { clinic_id: { [Op.in]: clinic_ids } },
        order: [['id', 'ASC']],
        raw: true
    });
    const imagesByClinic = {};
    imageRows.forEach(row => {
        if (!imagesByClinic[row.clinic_id]) imagesByClinic[row.clinic_id] = [];
        imagesByClinic[row.clinic_id].push(row.file_url);
    });

    return Promise.all(clinics.map(async clinic => ({
        ...clinic,
        images: await Promise.all(
            (imagesByClinic[clinic.id] || []).map(key => FileFunctions.getFromS3(key))
        )
    })));
}

const createClinicForDoctor = async (doctor_id, payload) => {
    const { name, google_map_link, phone, images: rawImages } = payload;

    const clinic = await Clinics.create({
        name,
        google_map_link,
        phone: phone || null
    });

    await Clinicdoctors.create({
        doctor_id,
        clinic_id: clinic.id
    });

    const files = rawImages ? (Array.isArray(rawImages) ? rawImages : [rawImages]) : [];
    const uploadedImages = await Promise.all(files.map(async (file) => {
        const uploaded = await FileFunctions.uploadToS3(file.filename, 'uploads/clinic_images', fs.readFileSync(file.path));
        await Clinicimages.create({
            clinic_id: clinic.id,
            file_url: uploaded.key,
            extension: uploaded.key.split('.').pop(),
            original_name: file.filename,
            size: fs.statSync(file.path).size
        });
        return FileFunctions.getFromS3(uploaded.key);
    }));

    return {
        ...clinic.toJSON(),
        images: uploadedImages
    };
}

const addDoctorClinic = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (!session_user.doctor_id) throw new Error('Doctor access required');

        const data = await createClinicForDoctor(session_user.doctor_id, req.payload);

        return res.response({
            success: true,
            message: 'Clinic added successfully',
            data
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}

const addDoctorClinicByAdmin = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (session_user.role !== 'ADMIN') throw new Error('Unauthorized');

        const { doctor_id } = req.params;
        const doctor = await Doctors.findOne({
            where: { id: doctor_id },
            attributes: ['id'],
            raw: true
        });
        if (!doctor) throw new Error('Doctor not found');

        const data = await createClinicForDoctor(doctor_id, req.payload);

        return res.response({
            success: true,
            message: 'Clinic added successfully',
            data
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}

const getMyClinics = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (!session_user.doctor_id) throw new Error('Doctor access required');

        const clinics = await getDoctorClinics(session_user.doctor_id);

        return res.response({
            success: true,
            message: 'Clinics fetched successfully',
            data: clinics
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}

const deleteClinicbydoctor = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (!session_user.doctor_id) throw new Error('Doctor access required');

        const { clinic_id } = req.params;
        const clinic = await Clinics.findOne({
            where: { id: clinic_id, doctor_id: session_user.doctor_id },
            attributes: ['id'],
            raw: true
        });
        if (!clinic) throw new Error('Clinic not found');

        await Clinics.destroy({
            where: { id: clinic_id }
        });

        return res.response({
            success: true,
            message: 'Clinic deleted successfully'
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}
const deleteClinicbyAdmin = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (session_user.role !== 'ADMIN') throw new Error('Unauthorized');

        const { clinic_id, doctor_id } = req.params;
        const clinic = await Clinics.findOne({
            where: { id: clinic_id, doctor_id: doctor_id },
            attributes: ['id'],
            raw: true
        });
        if (!clinic) throw new Error('Clinic not found');

        await Clinics.destroy({
            where: { id: clinic_id }
        });

        return res.response({
            success: true,
            message: 'Clinic deleted successfully'
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
}

// Ownership check: clinic must be linked to this doctor
const assertClinicBelongsToDoctor = async (clinic_id, doctor_id) => {
    const link = await Clinicdoctors.findOne({
        where: { clinic_id, doctor_id },
        attributes: ['clinic_id'],
        raw: true
    });
    if (!link) throw new Error('Clinic not found');
};

const updateClinicForDoctor = async (clinic_id, payload) => {
    const { name, google_map_link, phone, images: rawImages, remove_image_ids } = payload;

    // Update only the fields that were sent
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (google_map_link !== undefined) updateData.google_map_link = google_map_link;
    if (phone !== undefined) updateData.phone = phone || null;

    if (Object.keys(updateData).length) {
        await Clinics.update(updateData, { where: { id: clinic_id } });
    }

    // Optional: remove existing images by their Clinicimages id
    const removeIds = remove_image_ids
        ? (Array.isArray(remove_image_ids) ? remove_image_ids : [remove_image_ids])
        : [];
    if (removeIds.length) {
        await Clinicimages.destroy({
            where: { id: { [Op.in]: removeIds }, clinic_id }
        });
    }

    // Upload new images (same as create)
    const files = rawImages ? (Array.isArray(rawImages) ? rawImages : [rawImages]) : [];
    await Promise.all(files.map(async (file) => {
        const uploaded = await FileFunctions.uploadToS3(
            file.filename,
            'uploads/clinic_images',
            fs.readFileSync(file.path)
        );
        await Clinicimages.create({
            clinic_id,
            file_url: uploaded.key,
            extension: uploaded.key.split('.').pop(),
            original_name: file.filename,
            size: fs.statSync(file.path).size
        });
    }));

    // Return updated clinic with all its images
    const clinic = await Clinics.findOne({ where: { id: clinic_id }, raw: true });
    const imageRows = await Clinicimages.findAll({
        where: { clinic_id },
        order: [['id', 'ASC']],
        raw: true
    });
    const images = await Promise.all(
        imageRows.map(async row => ({
            id: row.id,
            url: await FileFunctions.getFromS3(row.file_url)
        }))
    );

    return { ...clinic, images };
};

const updateClinicbydoctor = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (!session_user.doctor_id) throw new Error('Doctor access required');

        const { clinic_id } = req.params;
        await assertClinicBelongsToDoctor(clinic_id, session_user.doctor_id);

        const data = await updateClinicForDoctor(clinic_id, req.payload);

        return res.response({
            success: true,
            message: 'Clinic updated successfully',
            data
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
};

const ClinicupdatebyAdmin = async (req, res) => {
    try {
        const session_user = req.headers.user;
        if (!session_user) throw new Error('Session expired');
        if (session_user.role !== 'ADMIN') throw new Error('Unauthorized');

        const { clinic_id, doctor_id } = req.params;
        await assertClinicBelongsToDoctor(clinic_id, doctor_id);

        const data = await updateClinicForDoctor(clinic_id, req.payload);

        return res.response({
            success: true,
            message: 'Clinic updated successfully',
            data
        }).code(200);

    } catch (error) {
        console.log(error);
        return res.response({
            success: false,
            message: error.message || 'Something went wrong',
        }).code(200);
    }
};







module.exports = {
    createClinic,
    addDoctorClinic,
    addDoctorClinicByAdmin,
    getMyClinics,
    getDoctorClinics,
    deleteClinicbydoctor,
    deleteClinicbyAdmin,
    updateClinicbydoctor,
    ClinicupdatebyAdmin
}