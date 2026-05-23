const mysql = require('mysql2/promise');
const fs = require('fs');
const path = require('path');

// بيانات المحلي
const localConfig = {
    host: 'localhost',
    user: 'root',
    password: 'salmaali',
    database: 'kayan_db',
};

// بيانات Railway
const railwayConfig = {
    host: 'shinkansen.proxy.rlwy.net',
    port: 40258,
    user: 'root',
    password: 'CtAxbiPlsOHJnpssQFOWJKBvmuGExCyn',
    database: 'railway',
};

async function migrateData() {
    try {
        console.log('🔄 جاري الاتصال بقاعدة البيانات المحلية...');
        const localConnection = await mysql.createConnection(localConfig);
        
        console.log('✅ متصل بقاعدة البيانات المحلية');
        
        // اقرأ schema.sql
        console.log('📖 جاري قراءة schema.sql...');
        const schemaPath = path.join(__dirname, 'schema.sql');
        const schemaSql = fs.readFileSync(schemaPath, 'utf8');
        
        // اتصل بـ Railway
        console.log('🔄 جاري الاتصال بـ Railway Database...');
        const railwayConnection = await mysql.createConnection(railwayConfig);
        
        console.log('✅ متصل بـ Railway Database');
        
        // تنفيذ schema.sql على Railway
        console.log('⚙️ جاري تنفيذ schema.sql على Railway...');
        const statements = schemaSql
            .split(';')
            .map(s => s.trim())
            .filter(s => s && !s.startsWith('--'));
        
        for (const statement of statements) {
            try {
                await railwayConnection.execute(statement);
            } catch (error) {
                console.warn('⚠️ تحذير:', error.message);
            }
        }
        
        console.log('✅ تم إنشاء الجداول بنجاح');
        
        // الآن انسخ البيانات
        console.log('📊 جاري نسخ البيانات...');
        
        // نسخ branches
        const [branches] = await localConnection.execute('SELECT * FROM branches');
        if (branches.length > 0) {
            for (const branch of branches) {
                await railwayConnection.execute(
                    'INSERT INTO branches (id, name, latitude, longitude, geofence_radius_meters) VALUES (?, ?, ?, ?, ?)',
                    [branch.id, branch.name, branch.latitude, branch.longitude, branch.geofence_radius_meters]
                );
            }
            console.log(`✅ تم نسخ ${branches.length} فرع`);
        }
        
        // نسخ departments
        const [departments] = await localConnection.execute('SELECT * FROM departments');
        if (departments.length > 0) {
            for (const dept of departments) {
                await railwayConnection.execute(
                    'INSERT INTO departments (id, name) VALUES (?, ?)',
                    [dept.id, dept.name]
                );
            }
            console.log(`✅ تم نسخ ${departments.length} قسم`);
        }
        
        // نسخ employees
        const [employees] = await localConnection.execute('SELECT * FROM employees');
        if (employees.length > 0) {
            for (const emp of employees) {
                await railwayConnection.execute(
                    'INSERT INTO employees (id, full_name, phone_number, national_id, username, password_hash, job_title, branch_id, department_id, device_id, status, role) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [emp.id, emp.full_name, emp.phone_number, emp.national_id, emp.username, emp.password_hash, emp.job_title, emp.branch_id, emp.department_id, emp.device_id, emp.status, emp.role]
                );
            }
            console.log(`✅ تم نسخ ${employees.length} موظف`);
        }
        
        // نسخ attendance_logs
        const [logs] = await localConnection.execute('SELECT * FROM attendance_logs');
        if (logs.length > 0) {
            for (const log of logs) {
                await railwayConnection.execute(
                    'INSERT INTO attendance_logs (id, employee_id, branch_id, check_in_at, latitude, longitude, distance_meters, device_id, method) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [log.id, log.employee_id, log.branch_id, log.check_in_at, log.latitude, log.longitude, log.distance_meters, log.device_id, log.method]
                );
            }
            console.log(`✅ تم نسخ ${logs.length} سجل حضور`);
        }
        
        await localConnection.end();
        await railwayConnection.end();
        
        console.log('\n🎉 تم نقل جميع البيانات بنجاح!');
        
    } catch (error) {
        console.error('❌ خطأ:', error.message);
        process.exit(1);
    }
}

migrateData();
