'use strict';
const {
  tables: {
    Permissions
  },
  sequelize
} = require('../config')
const {
  Model,
  DataTypes
} = require('sequelize');

class Permission extends Model {}
Permission.init({
  id: {
    allowNull: false,
    autoIncrement: true,
    primaryKey: true,
    type: DataTypes.INTEGER
  },
  feature: {
    type: DataTypes.STRING,
    allowNull: false,
    unique: true
  },
  label: {
    type: DataTypes.STRING,
    allowNull: false
  },
  description: {
    type: DataTypes.TEXT
  },
  is_active: {
    type: DataTypes.BOOLEAN,
    defaultValue: true
  }
}, {
  sequelize,
  paranoid: true,
  modelName: Permissions,
  tableName: Permissions,
});
module.exports = Permission;
