import { Module } from '@nestjs/common';
import { PublicDemoModule } from '../demo/public-demo.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { OrganizationsModule } from '../organizations/organizations.module.js';

@Module({ imports: [OrganizationsModule, PublicDemoModule], controllers: [AuthController], providers: [AuthService] })
export class AuthModule {}
