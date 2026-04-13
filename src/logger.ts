import pino from 'pino'

const createLogger = (pino as unknown as { default?: typeof pino }).default ?? pino

export const logger = createLogger({
  level: process.env.LOG_LEVEL ?? 'info',
  transport:
    process.env.NODE_ENV !== 'production'
      ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss' } }
      : undefined,
})
