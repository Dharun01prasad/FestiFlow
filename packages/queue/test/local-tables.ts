import { randomUUID } from 'node:crypto';
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { createDynamoQueueStore } from '../src/index.ts';

export const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT;
if (!endpoint || !/^http:\/\/(?:127\.0\.0\.1|localhost):\d+$/.test(endpoint)) {
  throw new Error('Set FESTIFLOW_DYNAMODB_ENDPOINT to a loopback HTTP URL with an explicit port.');
}
export const region = 'us-east-1';
const admin = new DynamoDBClient({ endpoint, region, credentials: { accessKeyId: 'local', secretAccessKey: 'local' } });
const created: string[] = [];
export async function freshTable() {
  const tableName = 'queue-test-' + randomUUID();
  await admin.send(new CreateTableCommand({
    TableName: tableName, BillingMode: 'PAY_PER_REQUEST',
    AttributeDefinitions: [{ AttributeName: 'pk', AttributeType: 'S' }, { AttributeName: 'sk', AttributeType: 'S' }],
    KeySchema: [{ AttributeName: 'pk', KeyType: 'HASH' }, { AttributeName: 'sk', KeyType: 'RANGE' }],
  }));
  created.push(tableName);
  return { tableName, connect: () => createDynamoQueueStore({ endpoint, tableName, region }) };
}
export async function cleanup() {
  for (const TableName of created) await admin.send(new DeleteTableCommand({ TableName }));
  admin.destroy();
}
