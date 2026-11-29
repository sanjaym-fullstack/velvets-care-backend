'use strict';

module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable('clinic_images', {
      id: {
        allowNull: false,
        autoIncrement: true,
        primaryKey: true,
        type: Sequelize.INTEGER
      },
      clinic_id: {
        type: Sequelize.INTEGER,
        allowNull: false
      },
      file_url: {
        type: Sequelize.STRING
      },
      extension: {
        type: Sequelize.STRING
      },
      original_name: {
        type: Sequelize.STRING
      },
      size: {
        type: Sequelize.INTEGER
      },
      createdAt: {
        allowNull: false,
        type: Sequelize.DATE
      },
      updatedAt: {
        allowNull: false,
        type: Sequelize.DATE
      },
      deletedAt: {
        allowNull: true,
        type: Sequelize.DATE
      }
    });

    await queryInterface.addIndex('clinic_images', ['clinic_id'], { name: 'clinic_images_clinic_id_idx' });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('clinic_images', 'clinic_images_clinic_id_idx');
    await queryInterface.dropTable('clinic_images');
  }
};
