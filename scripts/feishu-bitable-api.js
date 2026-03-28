/**
 * 飞书多维表格 API 工具脚本
 *
 * 功能：
 *   1. 获取 tenant_access_token（通过环境变量 FEISHU_APP_ID / FEISHU_APP_SECRET）
 *   2. 列出多维表格中所有表（tables）
 *   3. 列出指定表的所有字段（fields）
 *   4. 创建/更新公式字段
 *
 * 用法：
 *   node feishu-bitable-api.js <command> [args...]
 *
 * 命令：
 *   list-tables  <app_token>                    列出所有表
 *   list-fields  <app_token> <table_name>        列出指定表的所有字段
 *   set-formula  <app_token> <table_name> <field_name> <formula> [formatter]
 *                                               设置/更新公式字段
 *
 * 环境变量：
 *   FEISHU_APP_ID       飞书应用 App ID
 *   FEISHU_APP_SECRET   飞书应用 App Secret
 *
 * 示例：
 *   node feishu-bitable-api.js list-tables MIASw72fgiRMCxkyqhtcuSwVnPf
 *   node feishu-bitable-api.js list-fields MIASw72fgiRMCxkyqhtcuSwVnPf 客户档案表
 *   node feishu-bitable-api.js set-formula MIASw72fgiRMCxkyqhtcuSwVnPf 客户档案表 热爱得分 "(时间投入+想做什么)/15*100"
 *   node feishu-bitable-api.js set-formula MIASw72fgiRMCxkyqhtcuSwVnPf 客户档案表 热爱得分 "(A+B)/C*100" "0.00"
 */

const https = require('https');

// ==================== 通用 HTTP 请求 ====================

function request(method, path, body) {
  return new Promise((resolve, reject) => {
    const payload = body ? JSON.stringify(body) : null;
    const options = {
      hostname: 'open.feishu.cn',
      path: path,
      method: method,
      headers: {
        'Authorization': 'Bearer ' + global.accessToken,
        'Content-Type': 'application/json',
      }
    };
    if (payload) {
      options.headers['Content-Length'] = Buffer.byteLength(payload, 'utf8');
    }

    const req = https.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => data += chunk);
      res.on('end', () => {
        try {
          const result = JSON.parse(data);
          if (result.code === 0) {
            resolve(result);
          } else {
            reject(new Error(`API Error [${result.code}]: ${result.msg}`));
          }
        } catch (e) {
          reject(new Error('Invalid JSON response: ' + data));
        }
      });
    });

    req.on('error', reject);
    if (payload) req.write(payload, 'utf8');
    req.end();
  });
}

// ==================== 获取 Access Token ====================

async function getAccessToken() {
  const appId = process.env.FEISHU_APP_ID;
  const appSecret = process.env.FEISHU_APP_SECRET;

  if (!appId || !appSecret) {
    console.error('❌ 请设置环境变量 FEISHU_APP_ID 和 FEISHU_APP_SECRET');
    process.exit(1);
  }

  const result = await request('POST', '/open-apis/auth/v3/tenant_access_token/internal', {
    app_id: appId,
    app_secret: appSecret
  });

  global.accessToken = result.tenant_access_token;
  console.log(`✅ Access Token 获取成功 (有效期 ${result.expire}s)\n`);
}

// ==================== 列出所有表 ====================

async function listTables(appToken) {
  console.log(`📋 获取多维表格 [${appToken}] 的所有表...\n`);
  const result = await request('GET', `/open-apis/bitable/v1/apps/${appToken}/tables`);
  const tables = result.data.items;

  console.log('序号\tTable ID\t\t\t表名');
  console.log('─'.repeat(60));
  tables.forEach((t, i) => {
    console.log(`${i + 1}\t${t.table_id}\t${t.name}`);
  });
  console.log(`\n共 ${tables.length} 个表`);
  return tables;
}

// ==================== 列出指定表的所有字段 ====================

async function listFields(appToken, tableName) {
  // 先获取表列表找到 table_id
  const tables = await request('GET', `/open-apis/bitable/v1/apps/${appToken}/tables`);
  const table = tables.data.items.find(t => t.name === tableName);

  if (!table) {
    console.error(`❌ 未找到表「${tableName}」`);
    console.log('可用的表：');
    tables.data.items.forEach((t, i) => console.log(`  ${i + 1}. ${t.name}`));
    process.exit(1);
  }

  console.log(`📋 获取表「${tableName}」(${table.table_id}) 的所有字段...\n`);

  const result = await request('GET', `/open-apis/bitable/v1/apps/${appToken}/tables/${table.table_id}/fields`);
  const fields = result.data.items;

  console.log('字段名\t\t\t\tField ID\t\t类型');
  console.log('─'.repeat(80));
  fields.forEach(f => {
    console.log(`${f.field_name.padEnd(20)}\t${f.field_id}\t${f.ui_type || f.type}`);
  });
  console.log(`\n共 ${fields.length} 个字段`);
  return fields;
}

// ==================== 设置/更新公式字段 ====================

async function setFormula(appToken, tableName, fieldName, formula, formatter = '0.0') {
  // 获取 table_id
  const tables = await request('GET', `/open-apis/bitable/v1/apps/${appToken}/tables`);
  const table = tables.data.items.find(t => t.name === tableName);

  if (!table) {
    console.error(`❌ 未找到表「${tableName}」`);
    process.exit(1);
  }

  // 检查字段是否已存在
  const fieldsResult = await request('GET', `/open-apis/bitable/v1/apps/${appToken}/tables/${table.table_id}/fields`);
  const existingField = fieldsResult.data.items.find(f => f.field_name === fieldName);

  const body = {
    field_name: fieldName,
    type: 20, // 20 = 公式类型
    property: {
      formatter: formatter,
      formula_expression: formula,
      type: {
        data_type: 2,
        ui_property: { formatter: formatter },
        ui_type: 'Number'
      }
    }
  };

  let method, path, action;

  if (existingField) {
    // 更新已有字段
    method = 'PUT';
    path = `/open-apis/bitable/v1/apps/${appToken}/tables/${table.table_id}/fields/${existingField.field_id}`;
    action = '更新';
  } else {
    // 创建新字段
    method = 'POST';
    path = `/open-apis/bitable/v1/apps/${appToken}/tables/${table.table_id}/fields`;
    action = '创建';
  }

  console.log(`${action}公式字段「${fieldName}」...`);
  console.log(`表: ${tableName} (${table.table_id})`);
  console.log(`公式: ${formula}`);
  console.log(`格式: ${formatter}\n`);

  const result = await request(method, path, body);
  console.log(`✅ ${action}成功！`);
  console.log(`   字段 ID: ${result.data.field.field_id}`);
  console.log(`   字段名: ${result.data.field.field_name}`);
  console.log(`   公式: ${result.data.field.property.formula_expression}`);

  return result.data.field;
}

// ==================== 主入口 ====================

async function main() {
  const args = process.argv.slice(2);
  const command = args[0];

  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(__doc);
    process.exit(0);
  }

  await getAccessToken();

  try {
    switch (command) {
      case 'list-tables':
        await listTables(args[1]);
        break;

      case 'list-fields':
        await listFields(args[1], args[2]);
        break;

      case 'set-formula':
        await setFormula(args[1], args[2], args[3], args[4], args[5] || '0.0');
        break;

      default:
        console.error(`❌ 未知命令: ${command}`);
        console.log('可用命令: list-tables, list-fields, set-formula, help');
        process.exit(1);
    }
  } catch (err) {
    console.error(`❌ ${err.message}`);
    process.exit(1);
  }
}

main();
