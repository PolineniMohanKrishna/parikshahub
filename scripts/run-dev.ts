import { spawn } from 'child_process';

const services = [
  { name: 'applications', cmd: 'npm', args: ['--workspace=@parikshahub/applications-service', 'run', 'dev'] },
  { name: 'admit-worker', cmd: 'npm', args: ['--workspace=@parikshahub/applications-service', 'run', 'worker'] },
  { name: 'allocation', cmd: 'npm', args: ['--workspace=@parikshahub/allocation-service', 'run', 'dev'] },
  { name: 'allocation-worker', cmd: 'npm', args: ['--workspace=@parikshahub/allocation-service', 'run', 'worker'] },
  { name: 'scoring', cmd: 'npm', args: ['--workspace=@parikshahub/scoring-service', 'run', 'dev'] },
  { name: 'scoring-worker', cmd: 'npm', args: ['--workspace=@parikshahub/scoring-service', 'run', 'worker'] },
  { name: 'notifications', cmd: 'npm', args: ['--workspace=@parikshahub/notifications-service', 'run', 'dev'] },
  { name: 'notifications-worker', cmd: 'npm', args: ['--workspace=@parikshahub/notifications-service', 'run', 'worker'] },
  { name: 'read-model', cmd: 'npm', args: ['--workspace=@parikshahub/read-model-service', 'run', 'dev'] },
  { name: 'simulators', cmd: 'npm', args: ['--workspace=@parikshahub/simulators-service', 'run', 'dev'] },
  { name: 'gateway', cmd: 'npm', args: ['--workspace=@parikshahub/gateway', 'run', 'dev'] },
  { name: 'web', cmd: 'npm', args: ['--prefix', 'apps/web', 'run', 'dev'] },
];

const children = services.map((s) => {
  const child = spawn(s.cmd, s.args, {
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  child.on('exit', (code) => {
    if (code && code !== 0) {
      console.error(`[${s.name}] exited with code ${code}`);
    }
  });
  return child;
});

function shutdown() {
  for (const c of children) {
    c.kill('SIGINT');
  }
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
