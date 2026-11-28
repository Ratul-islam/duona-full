import mongoose from 'mongoose'
import { env } from './env.js'

export async function connectDB() {
  try {
    await mongoose.connect(env.MONGO_URL)
    console.log('MongoDB connected via Mongoose!')
  } catch (err) {
    console.error('MongoDB connection failed:', err)
    process.exit(1)
  }
}
