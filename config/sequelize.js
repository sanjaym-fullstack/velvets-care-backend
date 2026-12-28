const { Sequelize } = require("sequelize");
require('dotenv/config')
// database connection
const sequelize = new Sequelize(
  process.env.DB_NAME,
  process.env.DB_USERNAME,
  process.env.DB_PASSWORD,
  {
    host: process.env.DB_HOST,
    dialect: 'mysql',
    logging: false,
    // All timestamps stored/read in Indian Standard Time (UTC+5:30) so order,
    // appointment and other history times show correctly in India.
    timezone: 'Asia/Kolkata',
    dialectOptions: {
      timezone: '+05:30',
    },
    pool: {
      max: 100,
      min: 0,
      acquire: 30000,
      idle: 10000,
    },
  },
);

module.exports = sequelize;
