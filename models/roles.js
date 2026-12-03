'use strict';
const {
  tables: {
    Roles
  },
  sequelize
} = require('../config')
const {
  Model,
  DataTypes
} = require('sequelize');

class Role extends Model {}
Role.init({
  id: {
    allowNull: false,
    autoIncrement: true,
    primaryKey: true,
    type: DataTypes.INTEGER
  },
  name: {
    type: DataTypes.STRING,
    allowNull: false
  },
  role_id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    unique: true
  },
  permissions: {
    type: DataTypes.TEXT,
    allowNull: false
  }
}, {
  sequelize,
  paranoid: true,
  modelName: Roles,
  tableName: Roles,
});
module.exports = Role;
