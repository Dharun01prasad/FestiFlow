// Creates the FestiFlow tables in DynamoDB Local (idempotent). Local only: refuses non-localhost endpoints.
import { CreateTableCommand, DynamoDBClient, ListTablesCommand } from '@aws-sdk/client-dynamodb';

const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT ?? 'http://127.0.0.1:8000';
if (!/^http:\/\/(localhost|127\.0\.0\.1|host\.docker\.internal)(:\d+)?$/.test(endpoint)) {
  console.error(`Refusing: ${endpoint} is not a local DynamoDB endpoint.`);
  process.exit(1);
}
const client = new DynamoDBClient({ endpoint, region: 'us-east-1', credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const existing = new Set((await client.send(new ListTablesCommand({}))).TableNames ?? []);
for (const name of ['festiflow-queue', 'festiflow-app']) {
  if (existing.has(name)) { console.log(`exists ${name}`); continue; }
  await client.send(new CreateTableCommand({
    TableName: name,
    BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }));
  console.log(`created ${name}`);
}
