export const emailTemplates = {
  EMAIL_VERIFICATION: (otp: string, expiresIn: number) => ({
    subject: 'Verify your email',
    html: `<p>Your verification code is <b>${otp}</b>. It expires in ${expiresIn} minutes.</p>`,
  }),

  PASSWORD_RESET: (otp: string, expiresIn: number) => ({
    subject: 'Reset your password',
    html: `<p>Your password reset code is <b>${otp}</b>. It expires in ${expiresIn} minutes.</p>`,
  }),

  ACCOUNT_DELETION: (otp: string, expiresIn: number) => ({
    subject: 'Confirm deleting your account',
    html: `<p>Your code to delete your account is <b>${otp}</b>. It expires in ${expiresIn} minutes.</p><p>Deleting your account can't be undone. If you didn't ask for this, ignore this email: your account stays as it is.</p>`,
  }),

  TWO_FA: (otp: string, expiresIn: number) => ({
    subject: 'Your login code',
    html: `<p>Your login OTP is <b>${otp}</b>. It expires in ${expiresIn} minutes.</p>`,
  }),
}
