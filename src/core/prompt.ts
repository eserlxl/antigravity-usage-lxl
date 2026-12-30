import { createInterface } from 'node:readline/promises'

export async function ask(prompt: string): Promise<string | undefined> {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  try {
    // Readline can close without settling the question.
    const closed = new Promise<undefined>(resolve => rl.once('close', () => resolve(undefined)))
    return await Promise.race([closed, rl.question(prompt)])
  } catch {
    return undefined
  } finally {
    rl.close()
  }
}
