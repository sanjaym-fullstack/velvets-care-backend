const {
    SessionValidator
} = require('../middlewares')
const Boom = require('@hapi/boom');
// src/routes/authRoutes.js
const {
    ClinicController: {
        createClinic,
        addDoctorClinic,
        getMyClinics

    }
} = require('../controllers');
const {
    ClinicValidator: {
        clinicValidator,
        doctorClinicValidator
    },
    HeaderValidator,
} = require('../validators');


const tags = ["api", "Clinic"];

module.exports = [
    {
        method: 'POST',
        path: '/clinic',
        options: {
            description: 'Create a clinic',
            tags,
            validate: {
                payload: clinicValidator
            }
        },
        handler: createClinic
    },
    {
        method: 'POST',
        path: '/doctor/clinic',
        options: {
            description: 'Add a clinic to doctor profile',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                payload: doctorClinicValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                },
            },
            payload: {
                maxBytes: 20 * 1024 * 1024,
                parse: true,
                output: 'file',
                multipart: true,
                allow: 'multipart/form-data'
            },
            plugins: {
                'hapi-swagger': {
                    payloadType: 'form'
                }
            },
        },
        handler: addDoctorClinic
    },
    {
        method: 'GET',
        path: '/doctor/clinics',
        options: {
            description: 'Get own clinics list',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                },
            },
        },
        handler: getMyClinics
    }
]
