'use strict';
const { tables: { Admins } } = require('../config');

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn(Admins, 'role_id', {
      type: Sequelize.INTEGER,
      allowNull: true,
    });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn(Admins, 'role_id');
  }
};
