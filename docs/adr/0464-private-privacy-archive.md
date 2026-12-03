# ADR 0464 — Kişisel veri erişim paketini özel depoda hazırla

Durum: Kabul edildi

## Bağlam

Bir erişim isteğinin eşleşen yanıtları birden çok özgün yayına ve dosyaya yayılabilir. Dosya, yetkili kuruluş kullanıcısının inceleyebileceği özel bir çıktı olmalıdır.

## Karar

Eşleşen yanıtların kimliği, yayın bilgisi, tarihi ve saklanan değerleri `responses.json` içinde taşınır. Yanıtın temiz özel ekleri ortak ZIP yazıcısına akıtılır. Ek kimliği dosya adında korunur. Boyut ve SHA-256 doğrulanır. Satırlar ve ek referansları aynı tenant anlık görüntüsünden okunur.

Yazıcı geçici özel dosyada arşivi tamamlar ve depoya doğrulanmış baytları verir. Erişim işi tenant yetkisini başlarken ve sonucu bağlarken doğrular. İşlem `prepare` çağrısından sonra kimlikten oluşan çıkış olayı ile kuyruğa girer. İzinli tamamlanma, güncel çalıştırmanın tek özel dosya kimliğini istekle aynı işlemde ilişkilendirir. Hazırlama çağrısının tekrarı mevcut durumu döndürür.

## Sonuçlar

Başarılı paketin yedi günlük erişim penceresi vardır. Yanıt ve ek içerikleri olay yüklerinde yer almaz. Kuyruk ve indirme yalnız ilgili tenant talebini kullanır.
