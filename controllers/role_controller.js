const { Roles, Admins } = require('../models');

const ALLOWED_STATUSES = ['read', 'write', 'restricted'];

const PERMISSION_LIST = [
  { feature: 'dashboard', label: 'Dashboard', description: 'View dashboard stats and graphs' },
  { feature: 'roles', label: 'Roles Management', description: 'Create, update, delete admin roles' },
  { feature: 'admins', label: 'Admins Management', description: 'Create admins and assign roles' },
  { feature: 'products', label: 'Products', description: 'Add, edit, delete, view products' },
  { feature: 'categories', label: 'Categories', description: 'Manage product categories' },
  { feature: 'subcategories', label: 'Sub Categories', description: 'Manage product sub-categories' },
  { feature: 'brands', label: 'Brands', description: 'Manage product brands' },
  { feature: 'specializations', label: 'Doctor Specializations', description: 'Manage doctor specializations' },
  { feature: 'doctors', label: 'Doctors', description: 'Manage doctor profiles and details' },
  { feature: 'clinics', label: 'Clinics', description: 'Manage clinic details' },
  { feature: 'appointments', label: 'Appointments', description: 'Manage appointment booking and status' },
  { feature: 'orders', label: 'Orders', description: 'Manage product orders' },
  { feature: 'users', label: 'Users', description: 'Manage user accounts' },
  { feature: 'payouts', label: 'Payouts', description: 'Manage doctor payouts' },
  { feature: 'refunds', label: 'Refunds', description: 'Manage appointment refunds' },
  { feature: 'notifications', label: 'Notifications', description: 'Send push notifications' },
  { feature: 'banners', label: 'Banners', description: 'Manage app banners' },
  { feature: 'discounts', label: 'Discounts', description: 'Manage discount coupons' },
  { feature: 'prescriptions', label: 'Prescriptions', description: 'Manage medical prescriptions' }
];

const validatePermissions = (permissions) => {
  if (!permissions || typeof permissions !== 'object' || Array.isArray(permissions)) {
    throw new Error('Permissions must be an object of feature-wise keys');
  }
  const allowedFeatures = new Set(PERMISSION_LIST.map(p => p.feature));
  const cleaned = {};
  for (const [feature, status] of Object.entries(permissions)) {
    if (!allowedFeatures.has(feature)) {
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
    return res.response({
      success: true,
      message: 'Permissions fetched successfully',
      data: {
        allowed_statuses: ALLOWED_STATUSES,
        permissions: PERMISSION_LIST
      }
    }).code(200);
  } catch (error) {
    console.error(error);
    return res.response({
      success: false,
      message: error.message || 'Something went wrong'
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
      message: error.message || 'Something went wrong',
    }).code(200);
  }
};

const createRole = async (req, res) => {
  try {
    const session_user = req.headers.user;
    await requireSuperAdmin(session_user);

    const { name, role_id, permissions } = req.payload;
    if (!name) throw new Error('Role name is required');
    if (role_id === undefined || role_id === null) throw new Error('Role ID is required');

    const existing = await Roles.findOne({ where: { role_id } });
    if (existing) throw new Error('Role ID already exists');

    const perms = validatePermissions(permissions);

    const role = await Roles.create({
      name,
      role_id,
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
      message: error.message || 'Something went wrong',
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
      updateData.permissions = JSON.stringify(validatePermissions(permissions));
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
      message: error.message || 'Something went wrong',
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
      message: error.message || 'Something went wrong',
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
      message: error.message || 'Something went wrong',
    }).code(200);
  }
};

module.exports = {
  getAllRoles,
  getPermissions,
  createRole,
  updateRole,
  deleteRole,
  assignRoleToAdmin,
};
