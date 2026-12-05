import { startGatewayService } from './app';

if (require.main === module) {
  startGatewayService().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
