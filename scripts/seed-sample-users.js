require('dotenv').config();

const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');

const prisma = new PrismaClient();
const usernames = ['karen', 'mack', 'todd'];
const password = process.env.SAMPLE_USER_PASSWORD;
const modes = ['easy', 'medium', 'hard', 'easy'];
const positions = ['Under the gun', 'Hijack', 'Cutoff', 'Button', 'Small blind', 'Big blind'];
const hands = ['A♠ K♥', 'Q♦ J♦', '8♣ 8♥', 'A♥ 5♥', 'K♣ Q♠', '9♠ 9♦', 'J♣ 10♣', 'A♦ 4♠'];
const results = {
  karen: [true, true, false, true, true, false, true, true, true, false, true, true, false, true, true, true, false, true, true, false],
  mack:  [true, false, true, true, false, true, true, true, false, true, true, false, true, true, false, true, true, true, false, true],
  todd:  [false, true, true, false, true, true, false, true, true, true, false, true, true, false, true, true, true, false, true, true],
};

async function main() {
  if (!password || password.length < 8) throw new Error('Set SAMPLE_USER_PASSWORD to the sample accounts password (at least 8 characters).');

  for (const username of usernames) {
    const email = `${username}@example.test`;
    const existing = await prisma.user.findFirst({ where: { OR: [{ username }, { email }] } });
    if (existing) {
      console.log(`Skipped ${username}: a user with that username or email already exists.`);
      continue;
    }

    const user = await prisma.user.create({
      data: {
        username,
        email,
        passwordHash: await bcrypt.hash(password, 12),
      },
    });

    const now = new Date();
    const midnightUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    const attempts = results[username].map((isCorrect, index) => {
      const dayOffset = 4 - Math.floor(index / 4);
      const correct = isCorrect;
      const action = index % 4 === 0 ? 'Raise' : index % 4 === 1 ? 'Call' : index % 4 === 2 ? 'Fold' : 'Raise';
      const recommended = correct ? action : (action === 'Raise' ? 'Fold' : 'Raise');
      const potOdds = 18 + ((index * 7 + username.length) % 40);
      return {
        userId: user.id,
        mode: modes[index % modes.length],
        position: positions[index % positions.length],
        hand: hands[(index + username.length) % hands.length],
        action,
        recommended,
        isCorrect: correct,
        actionCorrect: correct,
        potOdds,
        potOddsGuess: correct ? potOdds : Math.min(80, potOdds + 8),
        betSize: index % 4 === 2 ? 160 : null,
        createdAt: new Date(midnightUtc - dayOffset * 86_400_000 + (10 + (index % 4) * 2) * 3_600_000),
      };
    });

    await prisma.handAttempt.createMany({ data: attempts });
    console.log(`Created ${username}: ${email}, ${attempts.length} sample hands over 5 days.`);
  }
}

main()
  .catch((error) => { console.error(error.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
