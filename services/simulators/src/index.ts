import { startSimulatorsService } from './app';

if (require.main === module) {
  startSimulatorsService().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
