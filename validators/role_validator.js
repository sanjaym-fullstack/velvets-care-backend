const Joi = require('joi');

const roleIdParam = Joi.object({
  role_id: Joi.number().integer().required().messages({
    'number.base': 'Role ID must be a number',
    'number.integer': 'Role ID must be an integer',
    'any.required': 'Role ID is required',
  }),
});

const adminIdParam = Joi.object({
  admin_id: Joi.number().integer().required().messages({
    'number.base': 'Admin ID must be a number',
    'number.integer': 'Admin ID must be an integer',
    'any.required': 'Admin ID is required',
  }),
});

const createRoleValidator = Joi.object({
  name: Joi.string().trim().required().messages({
    'string.base': 'Role name must be a string',
    'string.empty': 'Role name is required',
    'any.required': 'Role name is required',
  }),
  role_id: Joi.number().integer().required().messages({
    'number.base': 'Role ID must be a number',
    'number.integer': 'Role ID must be an integer',
    'any.required': 'Role ID is required',
  }),
  permissions: Joi.object().optional().messages({
    'object.base': 'Permissions must be an object',
  }),
});

const updateRoleValidator = Joi.object({
  name: Joi.string().trim().optional().messages({
    'string.base': 'Role name must be a string',
    'string.empty': 'Role name cannot be empty',
  }),
  permissions: Joi.object().optional().messages({
    'object.base': 'Permissions must be an object',
  }),
});

const assignRoleValidator = Joi.object({
  role_id: Joi.number().integer().required().messages({
    'number.base': 'Role ID must be a number',
    'number.integer': 'Role ID must be an integer',
    'any.required': 'Role ID is required',
  }),
});

module.exports = {
  roleIdParam,
  adminIdParam,
  createRoleValidator,
  updateRoleValidator,
  assignRoleValidator,
};
