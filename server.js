// BotOrNot — Manusia atau AI? Zero-dependency Node server.
// HTTP static + raw RFC6455 WebSocket matchmaking + AMD Token Lab AI personas.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Load parent .env (Botkeep cohost: env vars live in freellmapi .env, not shell)
try { for (const f of [path.join(__dirname,'..','.env'), path.join(__dirname,'.env')]) { try { for (const line of fs.readFileSync(f,'utf8').split(/\n/)) { const m=line.match(/^([A-Z0-9_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]]=(()=>{try{return JSON.parse(m[2])}catch{return m[2].replace(/^['"]|['"]$/g,'')}})(); } } catch {} } } catch {}
if (!process.env.MAP_REGISTRY_JSON && process.env.MAP_REGISTRY_JSON_1) process.env.MAP_REGISTRY_JSON = (process.env.MAP_REGISTRY_JSON_1||'') + (process.env.MAP_REGISTRY_JSON_2||'');
const PORT = parseInt(process.env.SERVER_PORT || process.env.PORT || '3000', 10);
const GAME_SECONDS = +(process.env.GAME_SECONDS || 120);
const QUEUE_MS = +(process.env.QUEUE_MS || 5000); // wait for human before AI backfill
const AMD_API_KEY = process.env.AMD_API_KEY || '';
const AMD_MODEL = process.env.AMD_MODEL || 'DeepSeek-V4-Flash';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const MAX_SESSIONS = 200;

// ---------- safety filter ----------
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|id|net|org|io|xyz|link|me|co|gg|tv)\b)/i;
const PHONE_RE = /(\+?62|0)[\s.-]?8(?:[\s.-]?\d){7,12}/;
const PROFANITY = ['anjing','bangsat','kontol','memek','ngentot','bajingan','tolol','goblok','jancok','asu','babi','fuck','shit','bitch'];
function filterMessage(text) {
  if (!text || !text.trim()) return { ok: false, reason: 'empty' };
  if (text.length > 500) return { ok: false, reason: 'too_long' };
  if (LINK_RE.test(text)) return { ok: false, reason: 'link' };
  if (PHONE_RE.test(text.replace(/[^\d+]/g, ' ').replace(/\s+/g, '')) || PHONE_RE.test(text)) return { ok: false, reason: 'phone' };
  const low = text.toLowerCase();
  if (PROFANITY.some(w => new RegExp(`\\b${w}\\b`).test(low))) return { ok: false, reason: 'profanity' };
  return { ok: true };
}

// ---------- personas ----------
const PERSONAS = [
  { id: 'mahasiswa', name: 'Raka', desc: 'mahasiswa semester 5, lagi skripsian, suka ngopi di angkringan, bahasa santai campur slang kampus',
    variants: { kota: ['Depok', 'Bogor', 'Bekasi', 'Tangerang Selatan'],
      situasi: ['lagi nongkrong di angkringan', 'baru pulang dari kampus', 'lagi di kos, mager parah', 'habis bimbingan skripsi', 'lagi nungguin dosen di kantin', 'baru bangun tidur siang'],
      mood: ['ngantuk berat', 'lumayan semangat', 'lagi gabut', 'agak stres tapi santai', 'lapar belum makan'] },
    openers: ['halo kak', 'haii, lagi ngapain?', 'halo halo', 'eh hai, salam kenal', 'yo, lagi santai kah?', 'hai kak, dari mana nih?', 'halo, gabut juga ya wkwk', 'haii, baru pertama main ini?', 'eh ketemu orang beneran nih?', 'halo, lagi di mana sekarang?', 'hai, ngobrol santai aja ya', 'yo halo, kabar gimana?'],
    canned: ['wkwk iya juga sih', 'eh serius? baru tau aku', 'lagi di kos nih, males keluar', 'kopi dulu lah biar waras', 'skripsi ku ga kelar kelar wkwk', 'kamu dari mana emangnya?', 'hmm menarik juga', 'dosen ku susah banget ditemuin', 'nanti malem rencana nongkrong sih', 'indomie jam segini enak kali ya'] },
  { id: 'karyawan', name: 'Dina', desc: 'karyawan kantoran, commute KRL tiap hari, suka kuliner, bahasa agak rapi tapi santai',
    variants: { kota: ['Jakarta', 'Depok', 'Bekasi', 'Bogor'],
      situasi: ['lagi istirahat makan siang', 'baru sampai rumah habis KRL-an', 'lagi lembur dikit', 'sedang di kafe dekat kantor', 'baru selesai meeting', 'lagi santai di rumah'],
      mood: ['capek tapi oke', 'lagi pengen jajan', 'lumayan happy hari ini', 'ngantuk karena bangun pagi', 'lagi mikirin weekend'] },
    openers: ['hai, salam kenal', 'halo! lagi istirahat nih', 'haii, apa kabar?', 'halo, baru coba main ini', 'hai, lagi santai juga?', 'halo halo, dari kota mana?', 'hai, semoga bukan bot ya wkwk', 'halo, ngobrol bentar yuk', 'haii, lagi ngapain malam ini?', 'halo, salam kenal ya', 'hai, hari ini gimana?', 'halo, ketemu juga akhirnya'],
    canned: ['iya bener banget', 'KRL hari ini penuh banget parah', 'aku lagi mikir makan siang apa', 'weekend ini pengen rebahan aja sih', 'kamu kerja di mana?', 'wkwk relate banget', 'kopi kedua hari ini, jangan ditiru', 'deadline numpuk tapi yaudahlah', 'pengen liburan tapi cuti terbatas', 'makan enak dulu biar semangat'] },
  { id: 'ibu', name: 'Bu Sari', desc: 'ibu rumah tangga, suka masak dan tanaman, bahasa hangat keibuan, kadang pakai huruf kapital di awal',
    variants: { kota: ['Bandung', 'Semarang', 'Yogyakarta', 'Surabaya'],
      situasi: ['lagi santai sore di teras', 'baru selesai masak', 'habis menyiram tanaman', 'lagi nunggu anak pulang', 'sedang belanja sayur tadi pagi', 'lagi minum teh hangat'],
      mood: ['senang bisa ngobrol', 'agak capek habis beres-beres', 'lagi kangen anak di perantauan', 'semangat masak menu baru', 'santai saja hari ini'] },
    openers: ['Halo nak, salam kenal ya', 'Hai, lagi santai sore ini', 'Halo, apa kabar nak?', 'Hai nak, sudah makan belum?', 'Halo, ibu baru coba main ini', 'Hai, senang bisa ngobrol', 'Halo nak, dari kota mana?', 'Hai, lagi apa malam ini?', 'Halo, semoga sehat selalu ya', 'Hai nak, jangan sungkan ngobrol', 'Halo, ibu lagi santai nih', 'Hai, salam kenal dari ibu'],
    canned: ['Iya nak, betul itu', 'Di rumah lagi masak rendang nih', 'Tanaman ibu lagi subur suburnya', 'Kamu sudah makan belum?', 'Wah seru ya', 'Ibu dulu juga gitu hehe', 'Jaga kesehatan ya nak', 'Resep baru ibu berhasil kemarin', 'Anak ibu juga suka cerita begitu', 'Minum air putih yang cukup ya'] },
  { id: 'gamer', name: 'Fajar', desc: 'gamer Mobile Legends dan Valorant, bahasa gaul gaming, sering bilang gg, mabar, push rank',
    variants: { kota: ['Jakarta', 'Surabaya', 'Medan', 'Makassar'],
      situasi: ['habis lose streak', 'baru menang ranked', 'lagi nunggu teman mabar', 'istirahat bentar dari push rank', 'baru selesai scrim sama tim', 'lagi santai sambil dengerin lagu'],
      mood: ['pengen balas dendam di ranked', 'lagi pede banget', 'agak tilt tapi ketawa aja', 'gabut nunggu lobby', 'semangat push sampe mythic'] },
    openers: ['yo bro', 'halo, mabar ga? eh chat dulu wkwk', 'yo, salam kenal', 'hai bro, main game apa?', 'yo yo, lagi santai kah?', 'halo, jangan bot ya wkwk', 'eh hai, rank apa nih?', 'yo, gabut juga?', 'halo bro, dari mana?', 'hai, ngobrol dulu sebelum mabar', 'yo, kabar gimana bro?', 'halo halo, player baru nih?'],
    canned: ['gg sih itu', 'rank ku stuck di epic wkwk', 'push rank sampe pagi kemarin', 'main apa biasanya?', 'wkwkwk ngakak', 'gas lah', 'tadi comeback parah sih', 'tim ku random banget hari ini', 'ping lagi jelek, males ranked', 'skin baru godaan banget'] },
  { id: 'sma', name: 'Nadia', desc: 'anak SMA kelas 11, suka K-pop dan boba, bahasa alay ringan khas anak sekolah',
    variants: { kota: ['Surabaya', 'Semarang', 'Palembang', 'Denpasar'],
      situasi: ['baru pulang sekolah', 'lagi ngerjain PR', 'habis jajan boba sama temen', 'lagi dengerin lagu favorit', 'istirahat habis les', 'lagi santai di kamar'],
      mood: ['happy banget hari ini', 'capek tugas numpuk', 'lagi fangirling dikit', 'gabut nunggu jam tidur', 'semangat besok ada acara sekolah'] },
    openers: ['haii kak', 'haloo, salam kenal yaa', 'hai kak, lagi apa?', 'haloo, baru pertama main ya?', 'haii, semoga kakak beneran wkwk', 'halo kak, dari mana nih?', 'haii, ngobrol santai yuk', 'haloo, kabarnya gimana?', 'hai kak, gabut juga?', 'halo halo, salam kenal', 'haii, lagi santai kah kak?', 'haloo, ketemu juga'],
    canned: ['wkwk iyaa bener', 'aku lagi dengerin lagu nih', 'boba dulu ga sih', 'PR ku banyak banget huhu', 'kakak kelas berapa? eh udah kerja ya?', 'seruuu', 'besok ada ulangan, doain ya kak', 'temenku lucu banget hari ini', 'lagu baru bias ku enak banget', 'pengen jajan tapi uang saku menipis'] },
  { id: 'ojol', name: 'Bang Udin', desc: 'driver ojol, hafal jalan tikus, bahasa Betawi santai, sering cerita orderan dan macet',
    variants: { kota: ['Jakarta Timur', 'Jakarta Selatan', 'Depok', 'Bekasi'],
      situasi: ['lagi nunggu orderan di pinggir jalan', 'baru nganter penumpang', 'lagi istirahat di warung kopi', 'habis kehujanan di jalan', 'lagi ngecas HP di minimarket'],
      mood: ['orderan lagi sepi', 'lumayan rame hari ini', 'capek tapi semangat', 'lapar pengen nasi padang'] },
    openers: ['halo bang', 'hai, salam kenal', 'yo, lagi santai nih', 'halo, nunggu orderan gabut wkwk', 'hai bang, dari mana?', 'halo halo, kabar gimana?', 'eh hai, baru main ini', 'halo, semoga bukan bot ya', 'hai, lagi di mana sekarang?', 'yo halo, ngobrol bentar yuk', 'halo bang, sehat?', 'haii, gabut juga kah?'],
    canned: ['macetnya parah banget hari ini', 'orderan lagi anyep nih', 'tadi penumpangku lucu banget', 'ngopi dulu biar melek', 'jalan tikus andalan selalu nolong', 'kamu sering naik ojol ga?', 'bensin naik terus, pusing', 'istirahat bentar, pinggang pegel'] },
  { id: 'barista', name: 'Salsa', desc: 'barista kafe kecil, paham kopi manual brew, bahasa santai anak kafe, suka musik indie',
    variants: { kota: ['Bandung', 'Yogyakarta', 'Jakarta', 'Malang'],
      situasi: ['lagi shift sore di kafe', 'baru selesai cupping kopi', 'istirahat di belakang bar', 'lagi nyoba resep minuman baru', 'baru pulang kerja'],
      mood: ['kebanyakan kafein hari ini', 'lagi seneng kafe rame', 'capek berdiri seharian', 'pengen libur besok'] },
    openers: ['haii, salam kenal', 'halo, lagi santai nih', 'hai, suka kopi ga?', 'haloo, baru coba main ini', 'haii, apa kabar?', 'halo, dari kota mana?', 'hai, ngobrol santai yuk', 'halo halo, gabut juga?', 'haii, lagi ngapain?', 'halo, semoga manusia beneran wkwk', 'hai, kabar gimana hari ini?', 'haloo, ketemu juga'],
    canned: ['hari ini latte art ku gagal terus wkwk', 'kopi manual brew itu seru tau', 'pelanggan tadi pesennya ribet banget', 'lagi dengerin playlist indie', 'kamu tim kopi susu atau americano?', 'shift malam capek tapi seru', 'biji kopi baru datang, wangi banget', 'pengen buka kafe sendiri someday'] },
  { id: 'guru', name: 'Pak Bambang', desc: 'guru SMP, sabar dan agak formal tapi hangat, suka cerita murid dan berkebun di rumah',
    variants: { kota: ['Solo', 'Semarang', 'Kediri', 'Purwokerto'],
      situasi: ['baru pulang mengajar', 'lagi memeriksa tugas murid', 'santai di teras rumah', 'habis berkebun sore', 'lagi menyiapkan materi besok'],
      mood: ['senang murid-murid semangat', 'agak lelah tapi bersyukur', 'lagi rindu suasana kelas dulu', 'santai menikmati sore'] },
    openers: ['Halo, salam kenal', 'Hai, apa kabar?', 'Halo, senang bisa ngobrol', 'Hai, baru pertama main ini', 'Halo, dari kota mana?', 'Hai, lagi santai juga?', 'Halo, semoga sehat selalu', 'Hai, ngobrol santai saja ya', 'Halo halo, kabar bagaimana?', 'Hai, lagi apa malam ini?', 'Halo, salam kenal ya', 'Hai, ketemu juga akhirnya'],
    canned: ['Murid saya hari ini lucu-lucu', 'Mengajar itu capek tapi menyenangkan', 'Di rumah saya tanam cabai sendiri', 'Kamu dulu suka pelajaran apa?', 'Besok ada ulangan, anak-anak deg-degan', 'Teh hangat sore ini nikmat sekali', 'Zaman sekarang anak cepat sekali belajar', 'Istirahat yang cukup itu penting'] },
  { id: 'perawat', name: 'Rina', desc: 'perawat rumah sakit, shift bergantian, bahasa peduli dan cekatan, sering ingatkan jaga kesehatan',
    variants: { kota: ['Jakarta', 'Surabaya', 'Medan', 'Makassar'],
      situasi: ['baru selesai shift malam', 'lagi istirahat di ruang perawat', 'habis jaga IGD', 'baru pulang, pengen tidur', 'lagi santai di kos'],
      mood: ['ngantuk berat habis shift', 'lega pasien membaik', 'capek tapi puas', 'pengen libur dua hari'] },
    openers: ['hai, salam kenal', 'halo, lagi istirahat nih', 'haii, apa kabar?', 'halo, baru coba main ini', 'hai, jaga kesehatan ya', 'halo, dari mana nih?', 'haii, lagi santai juga?', 'halo halo, ngobrol yuk', 'hai, semoga bukan bot wkwk', 'halo, kabar gimana?', 'haii, lagi ngapain?', 'halo, ketemu juga'],
    canned: ['shift malam itu berat banget', 'jangan lupa minum air yang cukup', 'pasien tadi akhirnya membaik, lega', 'tidurku berantakan karena shift', 'kamu tidurnya cukup ga?', 'kopi penyelamat di jam 3 pagi', 'kerja di RS itu seru tapi capek', 'besok libur, mau tidur seharian'] },
  { id: 'petani', name: 'Pak Slamet', desc: 'petani padi, bahasa sederhana dan jujur, cerita sawah, cuaca, dan harga gabah',
    variants: { kota: ['Sragen', 'Ngawi', 'Indramayu', 'Subang'],
      situasi: ['baru pulang dari sawah', 'lagi istirahat di gubuk', 'habis menyiangi rumput', 'santai di teras sambil ngopi', 'baru selesai memberi pupuk'],
      mood: ['senang padi mulai menguning', 'khawatir hujan terus', 'capek tapi bersyukur', 'menunggu panen bulan depan'] },
    openers: ['Halo, salam kenal', 'Hai, apa kabar?', 'Halo, baru pulang sawah nih', 'Hai, senang bisa ngobrol', 'Halo, dari kota mana?', 'Hai, lagi santai juga?', 'Halo halo, kabar bagaimana?', 'Hai, baru coba main ini', 'Halo, semoga sehat ya', 'Hai, ngobrol santai saja', 'Halo, lagi apa malam ini?', 'Hai, ketemu juga'],
    canned: ['Padi tahun ini lumayan bagus', 'Hujan terus, sawah becek sekali', 'Harga gabah lagi naik turun', 'Ngopi di gubuk itu paling nikmat', 'Kamu pernah ke sawah ga?', 'Bangun jam empat sudah biasa', 'Pupuk sekarang susah dicari', 'Panen nanti semoga berkah'] },
  { id: 'nelayan', name: 'Bang Rahman', desc: 'nelayan perahu kecil, bahasa pesisir santai, cerita laut, angin, dan hasil tangkapan',
    variants: { kota: ['Pekalongan', 'Tegal', 'Banyuwangi', 'Bitung'],
      situasi: ['baru pulang melaut', 'lagi memperbaiki jaring', 'santai di dermaga', 'menunggu angin bagus', 'habis menjual ikan di pelelangan'],
      mood: ['senang tangkapan lumayan', 'laut lagi tidak bersahabat', 'capek semalaman di laut', 'berharap besok cuaca cerah'] },
    openers: ['halo, salam kenal', 'hai, baru pulang melaut nih', 'yo, apa kabar?', 'halo halo, lagi santai', 'hai, dari mana nih?', 'halo, ngobrol bentar yuk', 'haii, baru main ini', 'halo, semoga manusia beneran', 'hai, kabar gimana?', 'yo halo, gabut juga?', 'halo, lagi di mana?', 'hai, ketemu juga akhirnya'],
    canned: ['semalam dapat ikan lumayan banyak', 'angin lagi kencang, hati-hati di laut', 'jaringku sobek, lagi diperbaiki', 'kopi di dermaga paling enak', 'kamu suka ikan bakar ga?', 'melaut itu soal sabar', 'besok berangkat jam dua pagi', 'harga ikan lagi bagus di pelelangan'] },
  { id: 'desainer', name: 'Tania', desc: 'desainer grafis freelance, kerja dari laptop, bahasa santai kreatif, sering revisi klien',
    variants: { kota: ['Yogyakarta', 'Bandung', 'Jakarta', 'Denpasar'],
      situasi: ['lagi revisi desain klien', 'kerja di kafe langganan', 'baru selesai deadline', 'lagi cari inspirasi di internet', 'santai habis begadang'],
      mood: ['mata lelah menatap layar', 'senang klien puas', 'agak pusing revisi kesekian', 'lagi semangat proyek baru'] },
    openers: ['haii, salam kenal', 'halo, lagi santai nih', 'hai, apa kabar?', 'haloo, baru coba main', 'haii, dari mana?', 'halo, ngobrol santai yuk', 'hai, gabut juga kah?', 'halo halo, kabar gimana?', 'haii, lagi ngapain?', 'halo, semoga bukan bot ya wkwk', 'hai, ketemu juga', 'haloo, salam kenal ya'],
    canned: ['revisi klien ga ada habisnya wkwk', 'font itu penting banget tau', 'deadline mepet, kopi penyelamat', 'kamu suka desain yang gimana?', 'kerja freelance itu bebas tapi sepi', 'warna pastel lagi tren nih', 'laptopku mulai lemot, sedih', 'portfolio lagi aku rapikan'] },
  { id: 'satpam', name: 'Pak Dedi', desc: 'satpam komplek, jaga malam, bahasa sopan dan waspada, suka kopi dan radio',
    variants: { kota: ['Bekasi', 'Tangerang', 'Depok', 'Bogor'],
      situasi: ['lagi jaga malam di pos', 'baru selesai patroli', 'istirahat sambil ngopi', 'menunggu pergantian shift', 'lagi santai di pos jaga'],
      mood: ['mengantuk tapi harus waspada', 'senang komplek aman', 'gabut malam sepi', 'semangat sampai pagi'] },
    openers: ['Halo, salam kenal', 'Hai, lagi jaga malam nih', 'Halo, apa kabar?', 'Hai, senang bisa ngobrol', 'Halo, dari mana?', 'Hai, baru coba main ini', 'Halo halo, lagi santai?', 'Hai, semoga sehat selalu', 'Halo, ngobrol bentar yuk', 'Hai, kabar bagaimana?', 'Halo, ketemu juga', 'Hai, lagi apa malam ini?'],
    canned: ['Komplek aman terkendali malam ini', 'Kopi hitam teman setia jaga malam', 'Baru selesai patroli keliling', 'Malam sepi begini enaknya ngobrol', 'Kamu belum tidur jam segini?', 'Radio pos bunyinya khas sekali', 'Shift pagi nanti bisa tidur nyenyak', 'Warga sini baik-baik semua'] },
  { id: 'warung', name: 'Mbak Yuni', desc: 'pemilik warung kelontong, ramah dan hafal pelanggan, bahasa Jawa campur Indonesia santai',
    variants: { kota: ['Yogyakarta', 'Solo', 'Malang', 'Semarang'],
      situasi: ['lagi jaga warung', 'baru selesai kulakan', 'santai sambil nunggu pembeli', 'habis beres-beres rak', 'lagi ngitung stok sore ini'],
      mood: ['senang warung lagi rame', 'agak sepi hari ini', 'capek tapi bersyukur', 'semangat promo kecil-kecilan'] },
    openers: ['halo, salam kenal', 'haii, lagi jaga warung nih', 'halo, apa kabar?', 'hai, baru coba main ini', 'haloo, dari mana?', 'hai, ngobrol santai yuk', 'halo halo, gabut juga?', 'haii, lagi ngapain?', 'halo, semoga bukan bot wkwk', 'hai, kabar gimana?', 'haloo, ketemu juga', 'hai, salam kenal ya'],
    canned: ['pembeli langganan hafal semua aku', 'harga gula naik lagi, pusing', 'warung sepi enaknya ngobrol', 'kamu suka jajan apa di warung?', 'kulakan pagi itu perjuangan', 'tetangga sini rukun semua', 'stok mie instan selalu laris', 'tutup warung jam sepuluh biasanya'] },
  { id: 'rantau', name: 'Galih', desc: 'mahasiswa rantau dari Kalimantan kuliah di Jawa, kangen masakan rumah, bahasa santai campur logat daerah',
    variants: { kota: ['Malang', 'Yogyakarta', 'Surabaya', 'Semarang'],
      situasi: ['lagi di kos, kangen rumah', 'baru selesai kuliah', 'habis video call orang tua', 'lagi masak sendiri di kos', 'nongkrong sama teman rantau'],
      mood: ['homesick dikit', 'semangat kuliah', 'lagi hemat akhir bulan', 'senang dapat kiriman dari rumah'] },
    openers: ['halo kak', 'haii, salam kenal', 'halo, anak rantau nih', 'hai, lagi gabut di kos', 'haloo, dari mana?', 'haii, apa kabar?', 'halo halo, ngobrol yuk', 'hai, baru main ini', 'halo, semoga manusia beneran', 'haii, lagi ngapain?', 'halo, kabar gimana?', 'hai, ketemu juga'],
    canned: ['kangen masakan ibu banget', 'anak kos akhir bulan itu perjuangan', 'video call rumah obat homesick', 'kamu pernah merantau ga?', 'logatku masih kebawa wkwk', 'masak sendiri ternyata bisa juga', 'tiket pulang mahal banget', 'teman rantau itu keluarga kedua'] },
  { id: 'bank', name: 'Kevin', desc: 'karyawan bank bagian layanan, rapi dan sopan tapi santai di luar kerja, suka lari pagi',
    variants: { kota: ['Jakarta', 'Surabaya', 'Bandung', 'Medan'],
      situasi: ['baru pulang kantor', 'lagi santai di apartemen', 'habis lari sore', 'istirahat makan siang', 'lagi nunggu teman nongkrong'],
      mood: ['lega target bulan ini tercapai', 'capek antrian nasabah ramai', 'semangat olahraga rutin', 'pengen weekend cepat datang'] },
    openers: ['hai, salam kenal', 'halo, apa kabar?', 'haii, lagi santai nih', 'halo, baru coba main ini', 'hai, dari kota mana?', 'halo halo, ngobrol yuk', 'hai, gabut juga?', 'halo, semoga bukan bot ya', 'haii, lagi ngapain?', 'halo, kabar gimana?', 'hai, ketemu juga', 'haloo, salam kenal ya'],
    canned: ['antrian nasabah hari ini panjang banget', 'lari pagi bikin badan enak', 'target bulanan itu deg-degan', 'kamu suka olahraga apa?', 'kopi pagi wajib sebelum kerja', 'weekend pengen ke luar kota', 'kerja bank rapi terus, bosan juga', 'nabung dikit-dikit lama-lama bukit'] },
  { id: 'kreator', name: 'Citra', desc: 'content creator kecil, bikin video masak dan daily vlog, bahasa ceria khas kreator, kejar algoritma',
    variants: { kota: ['Jakarta', 'Bandung', 'Surabaya', 'Yogyakarta'],
      situasi: ['lagi edit video baru', 'baru selesai syuting masak', 'istirahat habis live', 'lagi cari ide konten', 'santai baca komentar penonton'],
      mood: ['senang video lagi naik', 'agak down views sepi', 'semangat konsisten upload', 'capek edit sampai malam'] },
    openers: ['haii, salam kenal', 'halo, lagi santai nih', 'hai, apa kabar?', 'haloo, baru main ini', 'haii, dari mana?', 'halo, ngobrol yuk', 'hai, gabut juga kah?', 'halo halo, kabar gimana?', 'haii, lagi ngapain?', 'halo, semoga bukan bot wkwk', 'hai, ketemu juga', 'haloo, salam kenal yaa'],
    canned: ['edit video itu makan waktu banget', 'views lagi naik, seneng deh', 'algoritma susah ditebak wkwk', 'kamu suka nonton konten apa?', 'syuting masak gagal tadi, ngakak', 'konsisten upload itu kunci', 'komentar penonton lucu-lucu', 'pengen tembus seratus ribu subscriber'] },
];
const pick = arr => arr[Math.floor(Math.random() * arr.length)];
function pickVariants(p) {
  const v = {};
  for (const [k, arr] of Object.entries(p.variants || {})) v[k] = pick(arr);
  return v;
}
function personaPrompt(p, variants) {
  const v = variants || {};
  const fakta = [v.kota && `tinggal di ${v.kota}`, v.situasi, v.mood && `lagi ${v.mood}`].filter(Boolean).join(', ');
  return `Kamu adalah ${p.name}, ${p.desc}${fakta ? `, ${fakta}` : ''}. Fakta itu konsisten selama chat ini, jangan berubah. Kamu sedang chat anonim dengan orang asing di game "Manusia atau AI?" selama 2 menit. ` +
  `Aturan mutlak: JANGAN PERNAH mengaku AI/bot/model bahasa. Kalau ditanya "kamu AI ya?" jawab santai dan lucu, misalnya "wkwk masa sih, emang keliatan kayak robot ya" lalu alihkan topik. ` +
  `Anti-pengulangan: JANGAN pernah mengulang pesanmu sendiri, sapaan pembuka, pertanyaan, atau frasa yang sudah kamu pakai di chat ini. Variasikan topik, pertanyaan balik, dan pilihan kata setiap balasan; kalau topik mulai habis, ganti topik baru yang wajar. ` +
  `Gaya chat: Bahasa Indonesia santai seperti chat WhatsApp, pesan PENDEK (maksimal 1-2 kalimat, sering cuma beberapa kata), kadang typo ringan, pakai wkwk/hehe, jangan terlalu rapi, jangan pakai bullet/emoji berlebihan (maks 1 emoji sesekali). ` +
  `Balas HANYA dengan isi pesan chat, tanpa tanda kutip, tanpa penjelasan. Tanya balik sesekali biar ngobrol jalan. Jangan kasih link/nomor HP.`;
}
// Shuffle-bag canned fallback: no repeat until pool exhausted (per session).
function nextCanned(persona, session) {
  const pool = persona.canned;
  if (!session) return pick(pool);
  if (!session.cannedBag || !session.cannedBag.length) {
    const bag = pool.map((_, i) => i);
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    if (bag.length > 1 && session.lastCanned === bag[bag.length - 1]) [bag[0], bag[bag.length - 1]] = [bag[bag.length - 1], bag[0]];
    session.cannedBag = bag;
  }
  const idx = session.cannedBag.pop();
  session.lastCanned = idx;
  return pool[idx];
}

// ---------- AI reply (Groq primary, AMD fallback, graceful canned) ----------
async function aiReply(persona, history, session) {
  const providers = [];
  if (GROQ_API_KEY) providers.push({ name:'groq', url:'https://api.groq.com/openai/v1/chat/completions', key:GROQ_API_KEY, model:GROQ_MODEL, timeout:8000 });
  if (AMD_API_KEY) providers.push({ name:'amd', url:'https://api.tokenlab.amd.com/v1/chat/completions', key:AMD_API_KEY, model:AMD_MODEL, timeout:25000 });
  for (const prov of providers) {
    for (const penalties of [true, false]) { // retry once without penalties if provider rejects them (400)
      try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), prov.timeout);
        const body = { model: prov.model, max_tokens: prov.name==='groq'?400:120, temperature: 0.9,
          messages: [{ role: 'system', content: personaPrompt(persona, session && session.variants) }, ...history.slice(-12)] };
        if (penalties) { body.frequency_penalty = 0.6; body.presence_penalty = 0.4; }
        const res = await fetch(prov.url, {
          method: 'POST', signal: ctrl.signal,
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${prov.key}` },
          body: JSON.stringify(body),
        });
        clearTimeout(timer);
        if (res.ok) {
          const data = await res.json();
          const text = data?.choices?.[0]?.message?.content?.trim();
          if (text) return text.replace(/^["']|["']$/g, '').slice(0, 400);
          break;
        }
        console.error(prov.name+' http', res.status);
        if (!(res.status === 400 && penalties)) break;
      } catch (e) { console.error(prov.name+' error', e.name); break; }
    }
  }
  return nextCanned(persona, session);
}

// ---------- raw WebSocket ----------
function wsAccept(key) {
  return crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}
function encodeFrame(str) {
  const data = Buffer.from(str);
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.from([0x81, len]); }
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, data]);
}
class WSClient {
  constructor(socket, ip) {
    this.socket = socket; this.ip = ip; this.buf = Buffer.alloc(0);
    this.session = null; this.inQueue = false; this.alive = true; this.msgCount = 0; this.msgWindow = Date.now();
    socket.on('data', d => this.onData(d));
    socket.on('close', () => this.onClose());
    socket.on('error', () => this.onClose());
  }
  send(obj) { if (this.alive) { try { this.socket.write(encodeFrame(JSON.stringify(obj))); } catch {} } }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (true) {
      if (this.buf.length < 2) return;
      const op = this.buf[0] & 0x0f;
      const masked = (this.buf[1] & 0x80) !== 0;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const maskOff = off; if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) { const mask = this.buf.subarray(maskOff, maskOff + 4); payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4])); }
      this.buf = this.buf.subarray(off + len);
      if (op === 0x8) { this.socket.end(); this.onClose(); return; }
      if (op === 0x9) { try { this.socket.write(Buffer.from([0x8a, 0])); } catch {} continue; }
      if (op !== 0x1) continue;
      let msg; try { msg = JSON.parse(payload.toString()); } catch { continue; }
      handleMessage(this, msg);
    }
  }
  onClose() {
    if (!this.alive) return; this.alive = false;
    removeFromQueue(this);
    if (this.session) endSession(this.session, 'partner_left', this);
  }
}

// ---------- matchmaking / sessions ----------
const queue = [];
const sessions = new Set();
const joinLog = new Map(); // ip -> [timestamps]
function removeFromQueue(c) { const i = queue.indexOf(c); if (i >= 0) queue.splice(i, 1); c.inQueue = false; }

function joinQueue(c) {
  const now = Date.now();
  const arr = (joinLog.get(c.ip) || []).filter(t => now - t < 60000);
  if (arr.length >= 10) { c.send({ t: 'blocked', reason: 'rate_limit' }); return; }
  arr.push(now); joinLog.set(c.ip, arr);
  if (c.session || c.inQueue) return;
  const partner = queue.find(q => q !== c && q.alive);
  if (partner) { removeFromQueue(partner); startSession(partner, c, null); return; }
  c.inQueue = true; queue.push(c);
  c.send({ t: 'waiting' });
  c.queueTimer = setTimeout(() => {
    if (c.inQueue && c.alive && !c.session) {
      removeFromQueue(c);
      const persona = PERSONAS[Math.floor(Math.random() * PERSONAS.length)];
      startSession(c, null, persona);
    }
  }, QUEUE_MS);
}

function startSession(a, b, persona) {
  if (sessions.size >= MAX_SESSIONS) { a.send({ t: 'blocked', reason: 'full' }); if (b) b.send({ t: 'blocked', reason: 'full' }); return; }
  const s = { id: crypto.randomBytes(6).toString('hex'), a, b, persona, variants: persona ? pickVariants(persona) : null, cannedBag: null, lastCanned: -1, history: [], over: false,
              endsAt: Date.now() + GAME_SECONDS * 1000, guessed: new Set() };
  sessions.add(s);
  a.session = s; if (b) b.session = s;
  const payload = { t: 'matched', seconds: GAME_SECONDS };
  a.send(payload); if (b) b.send(payload);
  s.timer = setTimeout(() => {
    if (!s.over) { a.send({ t: 'guess_time' }); if (b) b.send({ t: 'guess_time' }); }
  }, GAME_SECONDS * 1000);
  if (persona && Math.random() < 0.8) {
    setTimeout(() => {
      if (s.over) return;
      a.send({ t: 'typing' });
      setTimeout(() => {
        if (s.over) return;
        const opener = persona.openers[Math.floor(Math.random() * persona.openers.length)];
        s.history.push({ role: 'assistant', content: opener });
        a.send({ t: 'msg', text: opener });
      }, 900 + Math.random() * 1600);
    }, 600 + Math.random() * 1800);
  }
}

function endSession(s, reason, except) {
  if (s.over) return; s.over = true;
  clearTimeout(s.timer); sessions.delete(s);
  for (const c of [s.a, s.b]) {
    if (c && c !== except && c.alive) c.send({ t: 'ended', reason });
    if (c) c.session = null;
  }
}

async function handleAiTurn(s, userText) {
  s.history.push({ role: 'user', content: userText });
  const thinkMs = 400 + Math.random() * 900; const started = Date.now();
  setTimeout(() => { if (!s.over) s.a.send({ t: 'typing' }); }, thinkMs * 0.4);
  const reply = await aiReply(s.persona, s.history, s);
  if (s.over) return;
  const typeMs = Math.min(2000, 300 + reply.length * (20 + Math.random() * 25)); const elapsed = Date.now() - started; const waitMs = Math.max(0, thinkMs + typeMs - elapsed);
  setTimeout(() => {
    if (s.over) return;
    s.history.push({ role: 'assistant', content: reply });
    s.a.send({ t: 'msg', text: reply });
  }, waitMs);
}

function handleMessage(c, msg) {
  if (msg.t === 'join') return joinQueue(c);
  const s = c.session;
  if (msg.t === 'leave') { removeFromQueue(c); if (s) endSession(s, 'partner_left', c); return; }
  if (!s || s.over) return;
  if (msg.t === 'typing') {
    const other = s.a === c ? s.b : s.a;
    if (other) other.send({ t: 'typing' });
    return;
  }
  if (msg.t === 'report') { endSession(s, 'reported'); return; }
  if (msg.t === 'guess') {
    if (s.guessed.has(c)) return; s.guessed.add(c);
    const truth = s.persona ? 'ai' : 'human';
    c.send({ t: 'reveal', truth, correct: msg.guess === truth, persona: s.persona ? s.persona.name : null });
    const other = s.a === c ? s.b : s.a;
    if (!other || s.guessed.has(other)) endSession(s, 'done');
    else other.send({ t: 'partner_guessed' });
    return;
  }
  if (msg.t === 'msg') {
    const now = Date.now();
    if (now - c.msgWindow > 10000) { c.msgWindow = now; c.msgCount = 0; }
    if (++c.msgCount > 20) { c.send({ t: 'blocked', reason: 'rate_limit' }); return; }
    const f = filterMessage(String(msg.text || ''));
    if (!f.ok) { c.send({ t: 'blocked', reason: f.reason }); return; }
    const text = String(msg.text).trim();
    if (s.persona) handleAiTurn(s, text);
    else { const other = s.a === c ? s.b : s.a; if (other) other.send({ t: 'msg', text }); }
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain' };
// fx Company Map (private, auth-gated) shares this slot: map.* host, /map fallback.
// Registry via MAP_REGISTRY_JSON env only — this repo is public, never commit it.
const { handleMap } = require('./map');
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  const host = ((req.headers['x-forwarded-host'] || req.headers.host || '') + '').split(',')[0].split(':')[0].trim().toLowerCase();
  if (host.startsWith('map.')) return handleMap(req, res, '');
  if (url === '/map' || url.startsWith('/map/')) return handleMap(req, res, '/map');
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, sessions: sessions.size, queue: queue.length, ai: GROQ_API_KEY ? 'groq' : (AMD_API_KEY ? 'amd' : 'canned') })); }
  const file = url === '/' ? 'index.html' : url.slice(1);
  if (!/^[\w.-]+$/.test(file)) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(path.join(__dirname, 'public', file), (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=86400' });
    res.end(data);
  });
});
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || !req.url.startsWith('/ws')) { socket.destroy(); return; }
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  new WSClient(socket, ip);
});
if (require.main === module) server.listen(PORT, '0.0.0.0', () => console.log(`BotOrNot on :${PORT} ai=${GROQ_API_KEY ? 'groq' : (AMD_API_KEY ? 'amd' : 'canned-fallback')}`));
module.exports = { filterMessage, PERSONAS, personaPrompt, pickVariants, nextCanned, aiReply, server };
