import { ServiceUnavailableException } from "@nestjs/common";
import nodemailer from "nodemailer";

export const emailVerificationEnabled = () =>
  Boolean(process.env.GMAIL_SMTP_USER && process.env.GMAIL_SMTP_APP_PASSWORD);

export async function sendEmailCode(email: string, code: string) {
  if (!emailVerificationEnabled())
    throw new ServiceUnavailableException("Email verification is unavailable.");
  const transport = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: {
      user: process.env.GMAIL_SMTP_USER,
      pass: process.env.GMAIL_SMTP_APP_PASSWORD,
    },
  });
  try {
    await transport.sendMail({
      from: process.env.GMAIL_SMTP_USER,
      to: email,
      subject: "Verify your MediVault email",
      text: `Your MediVault verification code is ${code}. It expires in 10 minutes.`,
    });
  } finally {
    transport.close();
  }
}
