/// <reference path="./.sst/platform/config.d.ts" />
export default $config({
  app(input) {
    return {
      home: 'aws',
      name: 'fantaseer-kit',
      protect: input?.stage === 'beta',
      removal: input?.stage === 'beta' ? 'retain' : 'remove'
    };
  },
  async run() {
    const vpc = new sst.aws.Vpc('MyVpc', { bastion: true, nat: { ec2: { instance: 't4g.nano' } } });
    const db = new sst.aws.Postgres('MyPostgres', {
      vpc,
      // Cheapest RDS Postgres SST offers: smallest instance class, minimum gp3 storage, single-AZ,
      // no read replicas, and no RDS Proxy (the proxy alone bills per vCPU-hour around the clock).
      instance: 't4g.micro',
      storage: '20 GB',
      multiAz: false,
      proxy: false,
      // The beta instance was lost while the AWS account was suspended; it is recreated from the final
      // snapshot AWS took on 2026-11-04. snapshotIdentifier only matters at creation, and ignoreChanges
      // stops a later edit of this value from replacing (and wiping) the live instance. Leave both in.
      transform: {
        instance: (args, opts) => {
          if ($app.stage !== 'beta') return;
          args.snapshotIdentifier =
            'final-fantaseer-kit-beta-mypostgresinstance-osdfsnkab134dd38-1741-4c03-b4c4-94fc3c179b27';
          opts.ignoreChanges = [...(opts.ignoreChanges ?? []), 'snapshotIdentifier'];
        }
      },
      dev: { host: 'localhost', port: 5433, username: 'root', password: 'mysecretpassword', database: 'local' }
    });

    // Serverless SvelteKit
    new sst.aws.SvelteKit('MyWeb', {
      vpc,
      link: [db],
      // Domain enters via the CDN transform, NOT the component's `domain` prop: the component prop also
      // arms CF_BLOCK_CLOUDFRONT_URL_INJECTION in the viewer-request function, 403ing the legacy
      // *.cloudfront.net URL that the RELEASED Twitch bundle still calls. The Cdn runs the full domain
      // lifecycle (ACM cert, DNS validation, alias records) either way, and routeSite routing is
      // host-agnostic, so both hostnames serve. Move this to a plain `domain:` prop once the reviewed
      // bundle pointing at the domain ships on Twitch.
      transform: {
        cdn: cdnArgs => {
          if ($app.stage === 'beta') cdnArgs.domain = { name: 'fantaseer.foobasaur.com', dns: sst.aws.dns({ override: true }) };
        },
        server: args => {
          args.memory = '4096 MB';
          args.timeout = '30 seconds';
        }
      },
      environment: {
        TWITCH_CLIENT_ID: process.env.TWITCH_CLIENT_ID!,
        TWITCH_CLIENT_SECRET: process.env.TWITCH_CLIENT_SECRET!,
        TWITCH_EXTENSION_SECRET: process.env.TWITCH_EXTENSION_SECRET!,
        TWITCH_EXTENSION_OWNER_ID: process.env.TWITCH_EXTENSION_OWNER_ID!,
        TWITCH_EXTENSION_CLIENT_ID: process.env.TWITCH_EXTENSION_CLIENT_ID!
      }
    });

    if ($app.stage === 'beta') {
      const { setupEmailForwarding } = await import('./infra/ses-forward');
      setupEmailForwarding();
    }
  }
});
