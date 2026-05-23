const path = require('path');
const mysql = require('mysql2/promise');

require('dotenv').config({ path: path.join(__dirname, '.env') });

const pool = mysql.createPool({
    host: process.env.DB_HOST || 'localhost',
    port: parseInt(process.env.DB_PORT || '3306', 10),
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD ?? '',
    database: process.env.DB_NAME || 'kayan_db',
    waitForConnections: true,
    connectionLimit: 10,
});

async function testConnection() {
    const connection = await pool.getConnection();
    connection.release();
    return true;
}

module.exports = pool;
module.exports.testConnection = testConnection;
