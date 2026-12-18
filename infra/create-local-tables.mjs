// Creates the FestiFlow tables in DynamoDB Local (idempotent). Local only: refuses non-localhost endpoints.
import { CreateTableCommand, DynamoDBClient, ListTablesCommand } from '@aws-sdk/client-dynamodb';

const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8000';
if (!/^http:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?$/.test(endpoint)) {
  console.error(`Refusing: ${endpoint} is not a local DynamoDB endpoint.`);
  process.exit(1);
}
const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const existing = new Set((await client.send(new ListTablesCommand({}))).TableNames ?? []);
// Optional suffix gives a run its own fresh tables (e.g. e2e against DynamoDB Local).
const suffix = process.env.FESTIFLOW_TABLE_SUFFIX ?? '';
if (!/^[A-Za-z0-9-]{0,40}$/.test(suffix)) { console.error('FESTIFLOW_TABLE_SUFFIX must be [A-Za-z0-9-]{0,40}'); process.exit(1); }
for (const name of [`festiflow-queue${suffix}`, `festiflow-app${suffix}`]) {
  if (existing.has(name)) { console.log(`exists ${name}`); continue; }
  await client.send(new CreateTableCommand({
    TableName: name,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }));
  console.log(`created ${name}`);
}
