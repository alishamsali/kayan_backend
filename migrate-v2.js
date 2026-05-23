/**
 * ترقية قاعدة البيانات: Geofencing + سجل الحضور
 * node migrate-v2.js
 */
const path = require('path');
const mysql = require('mysql2/promise');
require('dotenv').config({ path: path.join(__dirname, '.env') });

async function addColumnIfMissing(conn, table, column, definition) {
    const dbName = process.env.DB_NAME || 'kayan_db';
    const [rows] = await conn.query(
        `SELECT COUNT(*) AS c FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
        [dbName, table, column]
    );
    if (rows[0].c === 0) {
        await conn.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
        console.log(`✓ ${table}.${column}`);
    }
}

async function main() {
    const conn = await mysql.createConnection({
        host: process.env.DB_HOST || 'localhost',
        user: process.env.DB_USER || 'root',
        password: process.env.DB_PASSWORD ?? '',
        database: process.env.DB_NAME || 'kayan_db',
    });

    await addColumnIfMissing(conn, 'branches', 'latitude', 'DECIMAL(10, 7) NULL');
    await addColumnIfMissing(conn, 'branches', 'longitude', 'DECIMAL(10, 7) NULL');
    await addColumnIfMissing(conn, 'branches', 'geofence_radius_meters', 'INT DEFAULT 300');

    await conn.query(`
        CREATE TABLE IF NOT EXISTS attendance_logs (
            id INT AUTO_INCREMENT PRIMARY KEY,
            employee_id INT NOT NULL,
            branch_id INT NULL,
            check_in_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            latitude DECIMAL(10, 7) NULL,
            longitude DECIMAL(10, 7) NULL,
            distance_meters INT NULL,
            device_id VARCHAR(100) NULL,
            method ENUM('password', 'biometric', 'manual') DEFAULT 'password',
            FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
            FOREIGN KEY (branch_id) REFERENCES branches(id) ON DELETE SET NULL
        )
    `);
    console.log('✓ attendance_logs');

    await conn.query(`
        UPDATE branches SET
            latitude = 30.0444, longitude = 31.2357, geofence_radius_meters = 400
        WHERE id = 1
    `);
    await conn.query(`
        UPDATE branches SET
            latitude = 30.0131, longitude = 31.2089, geofence_radius_meters = 400
        WHERE id = 2
    `);
    await conn.query(`
        UPDATE branches SET
            latitude = 31.2001, longitude = 29.9187, geofence_radius_meters = 400
        WHERE id = 3
    `);
    console.log('✓ إحداثيات الفروع');

    await conn.end();
    console.log('\n✅ اكتملت الترقية v2');
}

main().catch((e) => {
    console.error('❌', e.message);
    process.exit(1);
});
