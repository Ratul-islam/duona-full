import nodemailer, { type Transporter } from 'nodemailer'
import 'dotenv/config'

interface EmailOptions {
  to: string
  subject: string
  html: string
}

let transporter: Transporter | null = null

// Built once on first use rather than on every email.
function getTransporter() {
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT ?? 587)
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: port === 465,
      auth: {
        user: process.env.SMTP_USER,
        pass: process.env.SMTP_PASS,
      },
    })
  }
  return transporter
}

export const sendEmail = async ({ to, subject, html }: EmailOptions) => {
  await getTransporter().sendMail({
    from: process.env.SMTP_FROM,
    to,
    subject,
    html,
  })
}
