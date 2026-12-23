import { randomUUID } from 'node:crypto';
import fastifyCookie from '@fastify/cookie';
import fastifyHelmet from '@fastify/helmet';
import fastifyMultipart from '@fastify/multipart';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import {
  FastifyAdapter,
  type NestFastifyApplication,
} from '@nestjs/platform-fastify';
import type { FastifyRequest } from 'fastify';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import {
  redactPath,
  RequestAudit,
} from './modules/auth/services/request-audit.service.js';
import type { Env } from './config/env.js';
import {
  DEFAULT_TRUSTED_PROXIES,
  trustProxies,
} from './common/utils/trust-proxy.js';
import { CORS_ALLOWED_HEADERS } from './common/utils/cors.js';

const app = await NestFactory.create<NestFastifyApplication>(
  AppModule,
  new FastifyAdapter({
    // Read before the app (and its ConfigService) exists; validateEnv checks the same value at start-up.
    trustProxy: trustProxies(
      process.env.TRUSTED_PROXIES || DEFAULT_TRUSTED_PROXIES,
    ),
    // One id per request: it is in every log line, in every audit row of the request, and in the X-Request-Id header.
    genReqId: () => randomUUID(),
    bodyLimit: 1024 * 1024,
    // The access log is written below, as one line per request, instead of Fastify's two.
    disableRequestLogging: true,
    // Access log: one JSON line per request and response. Tokens, cookies and download tickets never reach the log.
    logger: {
      level: process.env.LOG_LEVEL || 'info',
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'res.headers["set-cookie"]',
        ],
        remove: true,
      },
      serializers: {
        req: (req: FastifyRequest) => ({
          method: req.method,
          url: redactPath(req.url),
          ip: req.ip,
          userAgent: req.headers['user-agent'],
        }),
      },
    },
  }),
);
const config = app.get<ConfigService<Env, true>>(ConfigService);
const uploadBytes = config.get('UPLOAD_MAX_MB', { infer: true }) * 1024 * 1024;

app.setGlobalPrefix('api/v1');
await app.register(fastifyHelmet, {
  // The API answers with JSON, tiles and files only: nothing it sends may load or run anything.
  contentSecurityPolicy: {
    useDefaults: false,
    directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] },
  },
  crossOriginResourcePolicy: { policy: 'same-site' },
  frameguard: { action: 'deny' },
  referrerPolicy: { policy: 'no-referrer' },
});
await app.register(fastifyCookie);
// One file per upload, bounded in size; the form fields are small.
await app.register(fastifyMultipart, {
  limits: {
    files: 1,
    fileSize: uploadBytes,
    fields: 10,
    fieldSize: 4096,
    parts: 12,
  },
});
const QUIET = /\/gis\/layers\/(tiles|fonts)\//;
const fastify = app.getHttpAdapter().getInstance();
const requestAudit = app.get(RequestAudit);
// Access log: who asked for what, the answer and how long it took. Map tiles and fonts are logged only when they fail.
// The same request also goes to the audit trail (audit.events), unless its own code already wrote an event for it.
fastify.addHook('onResponse', async (request, reply) => {
  const ms = Math.round(reply.elapsedTime);
  if (reply.statusCode >= 400 || !QUIET.test(request.url)) {
    const user = (request as { user?: { userId: number } }).user?.userId;
    request.log.info(
      {
        method: request.method,
        url: redactPath(request.url.split('?')[0]!),
        status: reply.statusCode,
        ms,
        ip: request.ip,
        user,
      },
      'request',
    );
  }
  await requestAudit.record(request, reply.statusCode, ms);
});
fastify.addHook('onSend', async (request, reply) => {
  reply.header('X-Request-Id', request.id);
  // Answers of the API depend on who asks. A shared cache must never keep them (tiles set their own private rule).
  if (!reply.hasHeader('Cache-Control')) {
    reply.header('Cache-Control', 'no-store');
  }
});
app.useGlobalFilters(new AllExceptionsFilter());
app.useGlobalPipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
);
app.enableCors({
  origin: config.get('CORS_ORIGIN', { infer: true }),
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  // Only the headers the web app and the phone app send. Without this list every header a page asks for is allowed.
  allowedHeaders: CORS_ALLOWED_HEADERS,
  exposedHeaders: ['X-Request-Id', 'Content-Disposition', 'Retry-After'],
  maxAge: 600,
});
app.enableShutdownHooks();

// Fastify listens on localhost only unless told otherwise, and the proxy in front may be on another host. A caller that
// is not in TRUSTED_PROXIES is taken at its own address, so reaching the port directly cannot fake X-Forwarded-For.
await app.listen({
  port: config.get('PORT', { infer: true }),
  host: config.get('API_HOST', { infer: true }),
});
