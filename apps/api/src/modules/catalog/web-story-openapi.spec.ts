import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule,DocumentBuilder } from '@nestjs/swagger';
import { describe,expect,it } from 'vitest';
import { HomepageHighlightsController } from './homepage-highlights.controller';
import { HomepageHighlightsService } from './homepage-highlights.service';
import { readFileSync,writeFileSync } from 'node:fs';
import { join } from 'node:path';

@Module({controllers:[HomepageHighlightsController],providers:[{provide:HomepageHighlightsService,useValue:{}}]})
class StoryContractModule {}

describe('Web Story editorial OpenAPI contract',()=>{
 it('publishes the exact optional nested editorial DTO without broad changes',async()=>{
  const app=await NestFactory.create(StoryContractModule,{logger:false,abortOnError:false});
  try{
   const schemas=SwaggerModule.createDocument(app,new DocumentBuilder().build()).components!.schemas!;
   const p=join(__dirname,'../../../openapi.json');
   const artifact=JSON.parse(readFileSync(p,'utf8'));
   if(process.env.REGENERATE_STORY_CONTRACT==='1'){
    const existing=artifact.components.schemas;
    artifact.components.schemas=Object.fromEntries(Object.entries(existing).flatMap(([name,value])=>name==='HighlightSlideDto'?[['WebStoryEditorialDto',schemas.WebStoryEditorialDto],[name,value]]:name==='HighlightGroupDto'?[[name,schemas.HighlightGroupDto]]:[[name,value]]));
    writeFileSync(p,JSON.stringify(artifact,null,2)+'\n');
   }
   const committed=JSON.parse(readFileSync(p,'utf8')).components.schemas;
   expect(schemas.WebStoryEditorialDto).toEqual(committed.WebStoryEditorialDto);
   expect(schemas.HighlightGroupDto).toEqual(committed.HighlightGroupDto);
  } finally { await app.close(); }
 });
});
