// Runs the queue suite against @festiflow/queue once it reports 'implemented'.
// Set FESTIFLOW_DYNAMODB_ENDPOINT (e.g. http://localhost:8000) and
// FESTIFLOW_DYNAMODB_TABLE to also run the store suite against DynamoDB Local.
import { test } from 'node:test';
import { queueModule } from '@festiflow/queue';
import { runQueueConformance, runQueueStoreConformance } from '../src/index.ts';

if (queueModule.implementationStatus !== 'implemented') {
  test('@festiflow/queue conformance', { skip: '@festiflow/queue is still a placeholder (implementationStatus !== "implemented")' }, () => {});
} else {
  runQueueStoreConformance('queue memory store', () => queueModule.createMemoryQueueStore());
  runQueueConformance({ label: '@festiflow/queue', module: queueModule, proofSecretTodo: false });
  const endpoint = process.env.FESTIFLOW_DYNAMODB_ENDPOINT;
  const tableName = process.env.FESTIFLOW_DYNAMODB_TABLE;
  if (endpoint && tableName) {
    runQueueStoreConformance('queue dynamo store', () => queueModule.createDynamoQueueStore({ tableName, endpoint, region: process.env.AWS_REGION ?? 'us-east-1' }));
  } else {
    test('@festiflow/queue DynamoDB store conformance', { skip: 'FESTIFLOW_DYNAMODB_ENDPOINT / FESTIFLOW_DYNAMODB_TABLE not set' }, () => {});
  }
}
