'use strict';
const {
  Model,
  DataTypes
} = require('sequelize');
const {
  tables: {
    Clinicimages
  },
  sequelize
} = require('../config');

const Clinics = require('./clinics');
class ClinicImage extends Model {
}
ClinicImage.init({
  clinic_id: DataTypes.INTEGER,
  file_url: DataTypes.STRING,
  extension: DataTypes.STRING,
  original_name: DataTypes.STRING,
  size: DataTypes.INTEGER
}, {
  sequelize,
  paranoid: true,
  modelName: Clinicimages,
  tableName: Clinicimages,
});

ClinicImage.belongsTo(Clinics, { foreignKey: 'clinic_id', onDelete: 'CASCADE' });
Clinics.hasMany(ClinicImage, { foreignKey: 'clinic_id', onDelete: 'CASCADE' });
module.exports = ClinicImage;
