import { AfterViewInit, Component, HostListener, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';

interface Step {
  num: string;
  kicker: string;
  title: string;
  intro: string;
  why: string;
  color: 'blue' | 'teal' | 'amber' | 'violet' | 'rose';
  icon: string;
  points: { title: string; text: string; icon: string }[];
}

@Component({
  selector: 'app-home',
  standalone: true,
  imports: [CommonModule, RouterLink],
  templateUrl: './home.component.html',
  styleUrl: './home.component.css'
})
export class HomeComponent implements AfterViewInit, OnDestroy {
  menuOpen = false;
  scrolled = false;
  activeStep = 1;
  activeSection = 'how-it-works';

  readonly navLinks = [
    { label: 'How it works', href: '#how-it-works', id: 'how-it-works' },
    { label: 'The flow', href: '#the-flow', id: 'the-flow' },
    { label: 'Deep dive', href: '#deep-dive', id: 'deep-dive' },
    { label: 'Summary', href: '#summary', id: 'summary' }
  ];

  readonly railSteps = [
    { num: 1, label: 'Enter the room' },
    { num: 2, label: 'Type or move' },
    { num: 3, label: 'Merge safely' },
    { num: 4, label: 'Broadcast to all' },
    { num: 5, label: 'Smooth visuals' }
  ];

  readonly steps: Step[] = [
    { num: '01', kicker: 'Opening the live connection', title: 'Entering the room', intro: 'You open a room link and the portal gets you ready to collaborate in moments.', why: 'A persistent connection means updates can flow both ways instantly—no refreshing, no polling, no delay.', color: 'blue', icon: 'enter',
      points: [
        { title: 'You open the URL', text: 'Head to a room like <code>nexussync.app/room-1</code>. Angular loads the screen and fetches any text or drawings already saved there.', icon: 'link' },
        { title: 'The "phone call" starts', text: 'Angular opens a live, two-way WebSocket (STOMP) connection to the Spring Boot server. Unlike normal websites that hang up after loading, this line stays open the whole time you\'re in the room.', icon: 'phone' },
        { title: 'You appear on screen', text: 'The portal assigns you a random neon color and broadcasts your presence so other users see your colored badge pop into the top bar.', icon: 'user' }
      ] },
    { num: '02', kicker: 'Zero-lag UI', title: 'Typing or moving your mouse', intro: 'Imagine you type the letter <strong>"A"</strong> or move your mouse across the whiteboard. Here\'s what happens in that instant.', why: 'You never feel lag. The UI stays buttery smooth while the network works quietly in the background.', color: 'teal', icon: 'bolt',
      points: [
        { title: 'Instant screen update (Optimistic UI)', text: 'Angular doesn\'t wait for the server\'s permission. Using Angular Signals, it puts the letter "A" on your screen in <strong>0 ms</strong> so typing feels instantaneous.', icon: 'bolt' },
        { title: 'Smart throttling (RxJS)', text: 'If you wiggle your mouse wildly, RxJS filters the movements so it only sends ~30 updates per second instead of 1,000—keeping the network fast and lightweight.', icon: 'wave' },
        { title: 'Secret ID tagging', text: 'Before sending the letter "A" to the server, Angular attaches a tiny math label to it: a <em>position</em> (e.g., 1.5) and a <em>timestamp</em> (a Lamport Clock counter) to know the exact order of events.', icon: 'tag' }
      ] },
    { num: '03', kicker: 'Conflict-free merging', title: 'Inside the server', intro: 'Your message travels through the live WebSocket wire to the Spring Boot (Java) backend, where the real magic happens.', why: 'Two people can edit the same spot at the same time and nothing gets lost. The math guarantees a clean, consistent result for everyone.', color: 'amber', icon: 'merge',
      points: [
        { title: 'No waiting lines (no locking)', text: 'If your friend types "B" at the exact same millisecond, the server doesn\'t freeze or reject either of you. Both edits are accepted.', icon: 'users' },
        { title: 'The CRDT engine sorts it out', text: 'The Java backend runs CRDT math. It sees your "A" at position 1.5 and your friend\'s "B" at 1.5, compares timestamps, and neatly places "A" then "B" in order. Nobody\'s work is overwritten.', icon: 'spark' }
      ] },
    { num: '04', kicker: 'The Redis megaphone', title: 'Broadcasting to everyone', intro: 'What if you\'re connected to Server 1 and your friend is connected to Server 2? Everyone still stays in sync.', why: 'The room scales across many servers. No matter which one you\'re on, you see the same room in real time.', color: 'violet', icon: 'broadcast',
      points: [
        { title: 'Server 1 shouts to Redis', text: 'Spring Boot hands the new letter "A" to Redis Pub/Sub, a fast in-memory message broker.', icon: 'megaphone' },
        { title: 'Redis broadcasts to all servers', text: 'Redis instantly copies that message to Server 1, Server 2, Server 3—every server running the portal.', icon: 'globe' },
        { title: 'Servers push to browsers', text: 'Every Spring Boot server pushes the update down its open WebSocket connections to all users in <code>room-1</code>.', icon: 'users' }
      ] },
    { num: '05', kicker: 'Polished on every screen', title: 'Smooth visuals on your friend\'s screen', intro: 'The update arrives in your friend\'s browser and appears naturally, with no flicker or jank.', why: 'The end result feels natural and alive—like you\'re in the same room, even when you\'re miles apart.', color: 'rose', icon: 'cursor',
      points: [
        { title: 'Deduplication', text: 'Your own browser sees the message bounce back from Redis, notices "I already drew this!", and ignores the duplicate.', icon: 'check' },
        { title: 'Friend\'s screen updates', text: 'Your friend\'s Angular app receives the letter "A", updates its Signal, and the letter smoothly appears on their page.', icon: 'screen' },
        { title: 'Gliding cursors', text: 'Your friend\'s browser uses GPU-accelerated CSS animations to smoothly glide your colored mouse pointer across their screen—no choppy jumping.', icon: 'cursor' }
      ] }
  ];

  readonly deepCards = [
    { title: 'Optimistic updates', desc: 'Your own edits render locally in 0 ms. The server confirms in the background, so the interface never makes you wait.', pill: 'Feels instant', color: 'blue', icon: 'bolt' },
    { title: 'Smart throttling', desc: 'Mouse moves are sampled at ~30 per second instead of 1,000+. You keep the smoothness without flooding the network.', pill: 'Lightweight', color: 'teal', icon: 'wave' },
    { title: 'CRDT conflict resolution', desc: 'Every character gets a position and a Lamport timestamp. Concurrent edits merge deterministically—no overwrites, ever.', pill: 'No lost work', color: 'amber', icon: 'spark' },
    { title: 'Scale across servers', desc: 'Redis Pub/Sub fans each update out to every server. It doesn\'t matter which server you or your friend connected to.', pill: 'Multi-server ready', color: 'violet', icon: 'globe' },
    { title: 'GPU-gliding cursors', desc: 'Remote cursors animate with GPU-accelerated CSS transforms, so pointers glide smoothly instead of jumping between points.', pill: 'Buttery smooth', color: 'rose', icon: 'cursor' },
    { title: 'Duplicate-safe delivery', desc: 'When your own edit echoes back from the server, the client recognizes it and ignores it—no double characters, no flicker.', pill: 'Clean & consistent', color: 'green', icon: 'checkCircle' }
  ];

  private observer?: IntersectionObserver;
  private sectionObserver?: IntersectionObserver;

  ngAfterViewInit(): void { this.setupReveal(); this.setupStepObserver(); this.setupSectionObserver(); }
  ngOnDestroy(): void { this.observer?.disconnect(); this.sectionObserver?.disconnect(); }

  @HostListener('window:scroll') onScroll(): void { this.scrolled = window.scrollY > 10; }
  toggleMenu(): void { this.menuOpen = !this.menuOpen; }
  closeMenu(): void { this.menuOpen = false; }
  scrollTo(event: Event, targetId: string): void {
    const el = document.querySelector(targetId);
    if (el) { event.preventDefault(); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); this.closeMenu(); const id = targetId.replace('#',''); if (['how-it-works','the-flow','deep-dive','summary'].includes(id)) this.activeSection = id; }
  }
  trackByIndex(i: number): number { return i; }
  trackByTitle(_: number, item: { title: string }): string { return item.title; }

  private setupReveal(): void {
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const nodes = Array.from(document.querySelectorAll<HTMLElement>('.reveal'));
    if (prefersReduced) { nodes.forEach(n => n.classList.add('visible')); return; }
    this.observer = new IntersectionObserver((entries) => { entries.forEach(entry => { if (entry.isIntersecting) { (entry.target as HTMLElement).classList.add('visible'); this.observer?.unobserve(entry.target); } }); }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    nodes.forEach(n => this.observer!.observe(n));
  }
  private setupStepObserver(): void {
    const cards = Array.from(document.querySelectorAll<HTMLElement>('.step-card[data-step]'));
    if (!cards.length) return;
    const io = new IntersectionObserver((entries) => { entries.forEach(entry => { if (entry.isIntersecting) { const step = Number((entry.target as HTMLElement).dataset['step']); if (step) this.activeStep = step; } }); }, { rootMargin: '-25% 0px -55% 0px', threshold: 0 });
    cards.forEach(c => io.observe(c));
  }
  private setupSectionObserver(): void {
    const ids = ['how-it-works','the-flow','deep-dive','summary'];
    const sections = ids.map(id => document.getElementById(id)).filter(Boolean) as HTMLElement[];
    this.sectionObserver = new IntersectionObserver((entries) => { entries.forEach(entry => { if (entry.isIntersecting) this.activeSection = entry.target.id; }); }, { rootMargin: '-30% 0px -55% 0px', threshold: 0 });
    sections.forEach(s => this.sectionObserver!.observe(s));
  }
}
