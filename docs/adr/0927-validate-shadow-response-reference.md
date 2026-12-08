# ADR 0927 — Bölümlü yanıt olaylarının yanıt başvurusu

Durum: Kabul edildi

## Bağlam

Etkin yanıt olayı tablosu her olayın kendi kuruluşundaki yanıta bağlı olduğunu yabancı anahtarla doğrular. Bölümlü gölge, ilk kopyalama sırasında etkin tablonun denetimine dayanır. Etkin tablo değiştirilmeden önce aynı ilişki gölgede hazır olmalıdır.

## Karar

Operatör, kopyalama tamamlandıktan sonra gölgede `(tenant_id, submission_id)` yabancı anahtarını ayrı ve kısa bir işlemde `NOT VALID` olarak ekler. Sonraki işlem mevcut satırları `VALIDATE CONSTRAINT` ile denetler. PostgreSQL 19, yabancı anahtarı eklerken iki tabloda yazımı bekletebilen kilit alır. Ayrı doğrulama işlemi yeni yazımları engellemeyen kilit kullanır. [PostgreSQL 19 ALTER TABLE](https://www.postgresql.org/docs/19/sql-altertable.html)

## Sonuçlar

Mevcut tablo ve kullanıcı erişim yolu işlem boyunca çalışır. Kısa işlem kilidi alamazsa geri alınır. Doğrulama yarıda kalırsa yeni satırların denetimi sürer ve operatör doğrulamayı yeniden başlatabilir.
