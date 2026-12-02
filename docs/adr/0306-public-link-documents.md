# ADR 0306 — Anonim form bağlantısı belgeleri

Durum: Kabul edildi

## Bağlam

Paylaşılan adresler doğrudan tarayıcıda açılır. Bağlantının durumu bir yönetim oturumu kurulmadan anlaşılmalıdır.

## Karar

`/f/:tenantSlug/:formSlug` ve `/l/:token` aynı tenant kapsamlı çözümleyiciye gider. Bilinmeyen bağlantı 404, bilinen kapalı bağlantı 410 döner. `GET` ve `HEAD` kullanım sayacını değiştirmez. Yayınlanmış şemanın kapanış metni desteklenen dilde düz metin olarak gösterilir. Canlı adres respondent kabuğuna bağlanana kadar yalın form başlığını ve doldurma durumunu gösterir.

HTML önbelleğe alınmaz ve indekslenmez. Belgede token, özet, alıcı, prefill ve taslak yer almaz. Özel domain çözümlemesi P3-T14'te eklenir.

## Sonuçlar

Yönetici ve dolduran ayrı oturum yüzeylerini kullanır. Erişim denetimi public sayfayı açmakla veya önizlemekle bağlantı hakkını tüketmez.
