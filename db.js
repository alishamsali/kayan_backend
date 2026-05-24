const mysql = require('mysql2/promise');
require('dotenv').config();

// Support both Railway's MYSQL_URL and DATABASE_URL formats
const connectionUri = process.env.MYSQL_URL || process.env.DATABASE_URL;

let pool;

if (connectionUri) {
    // Parse Railway's MySQL URL: mysql://user:password@host:port/database
    pool = mysql.createPool({
        uri: connectionUri,
        waitForConnections: true,
        connectionLimit: 10,
        enableKeepAlive: true,
        keepAliveInitialDelayMs: 0,
    });
} else {
    // Fallback to individual environment variables for local development
    pool = mysql.createPool({
        host: process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.DB_PORT || '3306', 10),
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD || '',
        database: process.env.DB_NAME || 'kayan_db',
        waitForConnections: true,
        connectionLimit: 10,
        enableKeepAlive: true,
        keepAliveInitialDelayMs: 0,
    });
}

async function testConnection() {
    try {
        const connection = await pool.getConnection();
        connection.release();
        return true;
    } catch (error) {
        console.error('Database connection test failed:', error.message);
        throw error;
    }
}

module.exports = pool;
module.exports.testConnection = testConnection;
module.exports.execute = (...args) => pool.execute(...args);
module.exports.query = (...args) => pool.query(...args);
