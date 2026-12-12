-- CreateEnum
CREATE TYPE "SalesSource" AS ENUM ('TOROB', 'EMALLS', 'ANDROID_APP');

-- AlterTable
ALTER TABLE "Order" ADD COLUMN     "salesSource" "SalesSource";
