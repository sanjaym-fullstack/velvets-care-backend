'use strict';
const { tables: { Roles } } = require('../config');

const FEATURES = [
  'dashboard', 'products', 'orders', 'appointments', 'doctors', 'clinics',
  'admins', 'users', 'categories', 'brands', 'banners', 'discounts',
  'prescriptions', 'payouts', 'notifications', 'wishlist', 'cart'
];

const allWrite = {};
FEATURES.forEach((f) => { allWrite[f] = 'write'; });

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.bulkInsert(Roles, [
      {
        name: 'Super Admin',
        role_id: 0,
        permissions: JSON.stringify(allWrite),
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ], {});
  },

  async down(queryInterface, Sequelize) {
    await queryInterface.bulkDelete(Roles, { role_id: 0 }, {});
  }
};
