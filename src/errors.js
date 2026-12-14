// Foydalanuvchiga ko'rsatiladigan xatolar (HTTP status bilan).
// extra — javobga qo'shiladigan maydonlar (masalan { code: 'need_permission', perm: 'refund' }).
export class AppError extends Error {
  constructor(status, message, extra = null) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
export const badRequest = (msg) => new AppError(400, msg);
export const notFound = (msg = 'Не найдено') => new AppError(404, msg);
export const conflict = (msg) => new AppError(409, msg);
export const forbidden = (msg = 'Нет доступа', extra = null) => new AppError(403, msg, extra);
