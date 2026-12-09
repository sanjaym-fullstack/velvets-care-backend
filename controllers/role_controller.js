const { Roles, Admins, Permissions } = require('../models');

const ALLOWED_STATUSES = ['read', 'write', 'restricted'];

const formatError = (error) => {
  if (error && Array.isArray(error.errors) && error.errors.length) {
    return error.errors.map((e) => (e.path ? `${e.path}: ${e.message}` : e.message)).join(', ');
  }
  return (error && error.message) || 'Something went wrong';
};

const getValidFeatureKeys = async () => {
  const perms = await Permissions.findAll({
    where: { is_active: true },
    attributes: ['feature'],
    raw: true
  });
  return new Set(perms.map(p => p.feature));
};

const validatePermissions = (permissions, validFeatures) => {
  if (permissions === null || permissions === undefined) permissions = {};
  if (typeof permissions !== 'object' || Array.isArray(permissions)) {
    throw new Error('Permissions must be an object of feature-wise keys');
  }
  const cleaned = {};
  if (validFeatures) {
    for (const feature of validFeatures) {
      cleaned[feature] = 'restricted';
    }
  }
  for (const [feature, status] of Object.entries(permissions)) {
    if (validFeatures && !validFeatures.has(feature)) {
      throw new Error(`Unknown feature: "${feature}"`);
    }
    if (!ALLOWED_STATUSES.includes(status)) {
      throw new Error(`Permission for "${feature}" must be one of: read, write, restricted`);
    }
    cleaned[feature] = status;
  }
  return cleaned;
};

const getPermissions = async (req, res) => {
  try {
    const permissions = await Permissions.findAll({
      where: { is_active: true },
      attributes: ['feature', 'label', 'description'],
      order: [['feature', 'ASC']],
      raw: true
    });
    return res.response({
      success: true,
      message: 'Permissions fetched successfully',
      data: {
        allowed_statuses: ALLOWED_STATUSES,
        permissions
      }
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error)
    }).code(200);
  }
};

const requireSuperAdmin = async (session_user) => {
  if (!session_user) throw new Error('Session expired');
  const admin = await Admins.findByPk(session_user.id, { attributes: ['role_id'], raw: true });
  if (!admin) throw new Error('Admin not found');
  if (admin.role_id !== 0) throw new Error('Only Super Admin can perform this action');
};

const getAllRoles = async (req, res) => {
  try {
    const roles = await Roles.findAll({
      attributes: ['id', 'name', 'role_id', 'permissions'],
      order: [['role_id', 'ASC']],
      raw: true,
    });
    const parsed = roles.map((r) => ({
      ...r,
      permissions: r.permissions ? JSON.parse(r.permissions) : {},
    }));
    return res.response({
      success: true,
      message: 'Roles fetched successfully',
      data: parsed,
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error),
    }).code(200);
  }
};

const createRole = async (req, res) => {
  try {
    const session_user = req.headers.user;
    await requireSuperAdmin(session_user);

const { name, role_id, permissions } = req.payload;
    if (!name) throw new Error('Role name is required');
    
    let finalRoleId = role_id;
    if (finalRoleId === undefined || finalRoleId === null) {
      // paranoid:false so soft-deleted rows (still covered by the DB unique
      // constraint on role_id) are counted when picking the next id.
      const maxRole = await Roles.findOne({ order: [['role_id', 'DESC']], paranoid: false, raw: true });
      finalRoleId = maxRole ? maxRole.role_id + 1 : 1;
      if (finalRoleId <= 0) finalRoleId = 1;
    }
    
    const existing = await Roles.findOne({ where: { role_id: finalRoleId }, paranoid: false });
    if (existing) throw new Error('Role ID already exists');

    const validFeatures = await getValidFeatureKeys();
    const perms = validatePermissions(permissions, validFeatures);

    const role = await Roles.create({
      name,
      role_id: finalRoleId,
      permissions: JSON.stringify(perms),
    });

    return res.response({
      success: true,
      message: 'Role created successfully',
      data: { id: role.id, name: role.name, role_id: role.role_id, permissions: perms },
    }).code(201);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error),
    }).code(200);
  }
};

const updateRole = async (req, res) => {
  try {
    const session_user = req.headers.user;
    await requireSuperAdmin(session_user);

    const { role_id } = req.params;
    const { name, permissions } = req.payload;
    if (!role_id) throw new Error('Role ID is required');

    const role = await Roles.findOne({ where: { role_id } });
    if (!role) throw new Error('Role not found');
    if (role.role_id === 0 && name !== undefined && name !== role.name) {
      throw new Error('Super Admin role name cannot be changed');
    }

    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (permissions !== undefined) {
      const validFeatures = await getValidFeatureKeys();
      updateData.permissions = JSON.stringify(validatePermissions(permissions, validFeatures));
    }

    if (Object.keys(updateData).length === 0) {
      throw new Error('Nothing to update');
    }

    await role.update(updateData);

    const updated = await Roles.findOne({ where: { role_id }, raw: true });
    return res.response({
      success: true,
      message: 'Role updated successfully',
      data: {
        id: updated.id,
        name: updated.name,
        role_id: updated.role_id,
        permissions: updated.permissions ? JSON.parse(updated.permissions) : {},
      },
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error),
    }).code(200);
  }
};

const deleteRole = async (req, res) => {
  try {
    const session_user = req.headers.user;
    await requireSuperAdmin(session_user);

    const { role_id } = req.params;
    if (!role_id) throw new Error('Role ID is required');

    const role = await Roles.findOne({ where: { role_id } });
    if (!role) throw new Error('Role not found');
    if (role.role_id === 0) throw new Error('Super Admin role cannot be deleted');

    const assigned = await Admins.count({ where: { role_id } });
    if (assigned > 0) throw new Error('Role is assigned to one or more admins; remove assignments first');

    await role.destroy();
    return res.response({
      success: true,
      message: 'Role deleted successfully',
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error),
    }).code(200);
  }
};

const assignRoleToAdmin = async (req, res) => {
  try {
    const session_user = req.headers.user;
    await requireSuperAdmin(session_user);

    const { admin_id } = req.params;
    const { role_id } = req.payload;
    if (!admin_id) throw new Error('Admin ID is required');
    if (role_id === undefined || role_id === null) throw new Error('Role ID is required');

    const admin = await Admins.findByPk(admin_id);
    if (!admin) throw new Error('Admin not found');

    if (role_id !== 0) {
      const role = await Roles.findOne({ where: { role_id } });
      if (!role) throw new Error('Role not found');
    }

    await admin.update({ role_id });

    return res.response({
      success: true,
      message: 'Role assigned to admin successfully',
      data: { admin_id: admin.id, name: admin.name, email: admin.email, role_id },
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error),
    }).code(200);
  }
};

const getAdminPermissions = async (req, res) => {
  try {
    const { admin_id } = req.params;
    if (!admin_id) throw new Error('Admin ID is required');

    const admin = await Admins.findByPk(admin_id, { attributes: ['id', 'name', 'email', 'role_id'], raw: true });
    if (!admin) throw new Error('Admin not found');

    let permissions = null;
    let role_name = null;
    if (admin.role_id !== null && admin.role_id !== undefined) {
      const role = await Roles.findOne({ where: { role_id: admin.role_id }, attributes: ['name', 'permissions'], raw: true });
      if (role) {
        role_name = role.name;
        permissions = role.permissions ? JSON.parse(role.permissions) : {};
      }
    }

    return res.response({
      success: true,
      message: 'Admin permissions fetched successfully',
      data: {
        admin_id: admin.id,
        name: admin.name,
        email: admin.email,
        role_id: admin.role_id || null,
        role_name,
        permissions
      }
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: formatError(error)
    }).code(200);
  }
};

module.exports = {
  getAllRoles,
  getPermissions,
  getAdminPermissions,
  createRole,
  updateRole,
  deleteRole,
  assignRoleToAdmin,
};
