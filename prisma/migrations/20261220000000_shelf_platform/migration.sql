-- Where the user plays each game; nullable, so existing games stay unset.

-- CreateEnum
CREATE TYPE "Platform" AS ENUM ('PC', 'PLAYSTATION', 'XBOX', 'NINTENDO', 'MOBILE');

-- AlterTable
ALTER TABLE "Shelf" ADD COLUMN "platform" "Platform";
