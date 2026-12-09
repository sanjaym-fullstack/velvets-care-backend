'use strict';
const { tables: { Permissions } } = require('../config');

const DEFAULT_PERMISSIONS = [
  { feature: 'dashboard', label: 'Dashboard', description: 'View dashboard stats and graphs', is_active: true },
  { feature: 'roles', label: 'Roles Management', description: 'Create, update, delete admin roles', is_active: true },
  { feature: 'admins', label: 'Admins Management', description: 'Create admins and assign roles', is_active: true },
  { feature: 'products', label: 'Products', description: 'Add, edit, delete, view products', is_active: true },
  { feature: 'categories', label: 'Categories', description: 'Manage product categories', is_active: true },
  { feature: 'subcategories', label: 'Sub Categories', description: 'Manage product sub-categories', is_active: true },
  { feature: 'brands', label: 'Brands', description: 'Manage product brands', is_active: true },
  { feature: 'specializations', label: 'Doctor Specializations', description: 'Manage doctor specializations', is_active: true },
  { feature: 'doctors', label: 'Doctors', description: 'Manage doctor profiles and details', is_active: true },
  { feature: 'appointments', label: 'Appointments', description: 'Manage appointment booking and status', is_active: true },
  { feature: 'orders', label: 'Orders', description: 'Manage product orders', is_active: true },
  { feature: 'users', label: 'Users', description: 'Manage user accounts', is_active: true },
  { feature: 'payouts', label: 'Payouts', description: 'Manage doctor payouts', is_active: true },
  { feature: 'banners', label: 'Banners', description: 'Manage app banners', is_active: true },
  { feature: 'transactions', label: 'Transactions', description: 'Manage app transactions', is_active: true },
  { feature: 'payout_settings', label: 'Payout Settings', description: 'Manage payout settings for doctors', is_active: true },
];

module.exports = {
  async up(queryInterface, Sequelize) {
    const rows = DEFAULT_PERMISSIONS.map(p => ({
      ...p,
      createdAt: new Date(),
      updatedAt: new Date()
    }));
    await queryInterface.bulkInsert(Permissions, rows, {});
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.bulkDelete(Permissions, {}, {});
  }
};
