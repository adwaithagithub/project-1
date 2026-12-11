import { Routes } from '@angular/router';
import { HomeComponent } from './home.component';
import { RoomComponent } from './room.component';

export const routes: Routes = [
  { path: '', component: HomeComponent, title: 'NexusSync — How it works' },
  { path: 'room/:roomId', component: RoomComponent, title: 'NexusSync — Live Room' },
  { path: '**', redirectTo: '' }
];
