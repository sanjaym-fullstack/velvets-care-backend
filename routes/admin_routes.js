const {
    SessionValidator,

} = require('../middlewares')
const Boom = require('@hapi/boom');
const Joi = require('joi');
// src/routes/authRoutes.js
const {
    AdminController: {
        send_otp_admin,
        verify_otp_admin,
        fetchAdmins,
        createAdmin,
        sendNotification
    }
} = require('../controllers');
const {
    RoleController: {
        getAllRoles,
        getPermissions,
        getAdminPermissions,
        createRole,
        updateRole,
        deleteRole,
        assignRoleToAdmin
    }
} = require('../controllers');
const {
    AdminValidator: {
        login_admin,
        verify_otp_admin_validotor,
        update_admin_profile,
        Create_admin
    },
    RoleValidator: {
        roleIdParam,
        adminIdParam,
        createRoleValidator,
        updateRoleValidator,
        assignRoleValidator
    },
    HeaderValidator,
} = require('../validators');
const { validateSession } = require('../controllers/admin_controller');



const tags = ["api", "Admin"];

module.exports = [
    {
        method: 'POST',
        path: '/admin/send-otp',
        options: {
            description: 'Send otp to admin',
            tags,
            validate: {
                payload: login_admin,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: send_otp_admin,
    },

    {
        method: 'POST',
        path: '/admin/verify-otp',
        options: {
            description: 'Verify OTP',
            tags,
            validate: {
                payload: verify_otp_admin_validotor,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: verify_otp_admin,
    },

    {
        method: 'GET',
        path: '/admin/list',
        options: {
            description: 'Get list of admins',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: fetchAdmins,
    },
    {
        method: 'GET',
        path: '/admin/verify-session',
        options: {
            description: 'Get list of admins',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: validateSession,
    },
    {
        method: 'POST',
        path: '/admin/notification/send',
        options: {
            description: 'Send push notification to users/doctors or all',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                payload: Joi.object({
                    title: Joi.string().required(),
                    body: Joi.string().required(),
                    user_ids: Joi.array().items(Joi.number().integer()).optional(),
                    doctor_ids: Joi.array().items(Joi.number().integer()).optional(),
                    send_to_all: Joi.boolean().default(false)
                }),
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: sendNotification
    },
    {
        method: 'POST',
        path: '/admin/create',
        options: {
            description: 'Create admin',
            tags,
            pre: [
                SessionValidator
            ],
            validate: {
                payload: Create_admin,
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: createAdmin,
    },
    {
        method: 'GET',
        path: '/admin/roles',
        options: {
            description: 'Get all roles',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: getAllRoles,
    },
    {
        method: 'GET',
        path: '/admin/permissions',
        options: {
            description: 'Get all available permissions/features for role creation',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: getPermissions,
    },
    {
        method: 'GET',
        path: '/admin/admins/{admin_id}/permissions',
        options: {
            description: 'Get permissions assigned to a specific admin',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: adminIdParam,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: getAdminPermissions,
    },
    {
        method: 'POST',
        path: '/admin/roles',
        options: {
            description: 'Create a role',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                payload: createRoleValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: createRole,
    },
    {
        method: 'PUT',
        path: '/admin/roles/{role_id}',
        options: {
            description: 'Update a role',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: roleIdParam,
                payload: updateRoleValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: updateRole,
    },
    {
        method: 'DELETE',
        path: '/admin/roles/{role_id}',
        options: {
            description: 'Delete a role',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: roleIdParam,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: deleteRole,
    },
    {
        method: 'POST',
        path: '/admin/admins/{admin_id}/role',
        options: {
            description: 'Assign role to an admin',
            tags,
            pre: [SessionValidator],
            validate: {
                headers: HeaderValidator,
                params: adminIdParam,
                payload: assignRoleValidator,
                failAction: (request, h, err) => {
                    const errors = err.details.map(e => e.message);
                    throw Boom.badRequest(errors.join(', '));
                }
            }
        },
        handler: assignRoleToAdmin,
    }
];