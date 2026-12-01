const {
    SessionValidator
} = require('../middlewares')
const Boom = require('@hapi/boom');
const {
    ClinicController: {
        createClinic,
        addDoctorClinic,
        addDoctorClinicByAdmin,
        getMyClinics,
        updateClinicbydoctor,
        ClinicupdatebyAdmin,
        deleteClinicbydoctor,
        deleteClinicbyAdmin
    }
} = require('../controllers');
const {
    ClinicValidator: {
        clinicValidator,
        doctorClinicValidator,
        updateClinicValidator,
        deleteClinicValidator,
        deleteClinicByAdminValidator
    },
    DoctorValidator: {
        fetchSingleDoctorValidator
    },
    HeaderValidator,
} = require('../validators');

const tags = ["api", "Clinic"];

const failAction = (request, h, err) => {
    const errors = err.details.map(e => e.message);
    throw Boom.badRequest(errors.join(', '));
};

const multipartPayload = {
    maxBytes: 20 * 1024 * 1024,
    parse: true,
    output: 'file',
    multipart: true,
    allow: 'multipart/form-data'
};

const formPlugin = {
    'hapi-swagger': {
        payloadType: 'form'
    }
};

module.exports = [
    {
        method: 'POST',
        path: '/clinic',
        options: {
            description: 'Create clinic',
            tags,
            validate: {
                payload: clinicValidator,
                failAction
            }
        },
        handler: createClinic
    },
    {
        method: 'POST',
        path: '/doctor/clinic',
        options: {
            description: 'Add clinic',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                payload: doctorClinicValidator,
                failAction
            },
            payload: multipartPayload,
            plugins: formPlugin
        },
        handler: addDoctorClinic
    },
    {
        method: 'GET',
        path: '/doctor/clinics',
        options: {
            description: 'Get my clinics',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                failAction
            }
        },
        handler: getMyClinics
    },
    {
        method: 'POST',
        path: '/admin/doctor/{doctor_id}/clinic',
        options: {
            description: 'Add clinic to doctor',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                params: fetchSingleDoctorValidator,
                payload: doctorClinicValidator,
                failAction
            },
            payload: multipartPayload,
            plugins: formPlugin
        },
        handler: addDoctorClinicByAdmin
    },
     {
        method: 'PUT',
        path: '/doctor/clinic/{clinic_id}',
        options: {
            description: 'Update my clinic - doctor',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: deleteClinicValidator,
                payload: updateClinicValidator,
                failAction
            },
            payload: multipartPayload,
            plugins: formPlugin
        },
        handler: updateClinicbydoctor
    },
    {
        method: 'DELETE',
        path: '/doctor/clinic/{clinic_id}',
        options: {
            description: 'Delete my clinic',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: deleteClinicValidator,
                failAction
            }
        },
        handler: deleteClinicbydoctor
    },
 
    {
        method: 'PUT',
        path: '/admin/doctor/{doctor_id}/clinic/{clinic_id}',
        options: {
            description: 'Update clinic of doctor',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: deleteClinicByAdminValidator,
                payload: updateClinicValidator,
                failAction
            },
            payload: multipartPayload,
            plugins: formPlugin
        },
        handler: ClinicupdatebyAdmin
    },
    {
        method: 'DELETE',
        path: '/admin/doctor/{doctor_id}/clinic/{clinic_id}',
        options: {
            description: 'Delete clinic of doctor',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: deleteClinicByAdminValidator,
                failAction
            }
        },
        handler: deleteClinicbyAdmin
    }
]
