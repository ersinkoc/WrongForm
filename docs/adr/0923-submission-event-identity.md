# ADR 0923 — Yanıt olayı kimliğini aylık bölümlerden bağımsız tut

Durum: Kabul edildi

## Bağlam

PostgreSQL bölümlenmiş tablonun benzersiz anahtarına bölüm zaman sütununu eklemeyi gerektirir. Olay kimliği mevcut davranışta bütün kurulumda tekildir.

## Karar

Olayın kimliğini, kuruluşunu ve oluşturma zamanını kapsayan özel çekirdek dizini tekil kimliği tutar. Uyumluluk aşamasında mevcut tablo yazımları dizini aynı veritabanı işleminde günceller. Eski kayıtlar kurulum operatörünün kullandığı imleçli bakım komutuyla ve olay satırı kilidi altında hazırlanır. Uygulama rolü yalnız olay tablosuna erişir.

## Sonuçlar

Dizin, geçişte kullanılacak aynı kimlik ve kuruluş garantisini sağlar. Olay kaldırıldığında yalnız olayın türetilmiş dizin satırı aynı işlemde kaldırılır. [PostgreSQL bölüm anahtarları](https://www.postgresql.org/docs/18/ddl-partitioning.html)
