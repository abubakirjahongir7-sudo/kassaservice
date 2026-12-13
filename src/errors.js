// Foydalanuvchiga ko'rsatiladigan xatolar (HTTP status bilan).
export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const badRequest = (msg) => new AppError(400, msg);
export const notFound = (msg = 'Не найдено') => new AppError(404, msg);
export const conflict = (msg) => new AppError(409, msg);
