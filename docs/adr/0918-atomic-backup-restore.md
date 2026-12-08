# ADR 0918 — Kurulum arşivini tek işlemde boş hedefe yükle

Durum: Kabul edildi

## Bağlam

Operatörün geri yüklemeyi mevcut verileri ve yetkileri riske atmadan prova edebilmesi gerekir. PostgreSQL arşivi güvenilir kaynak girdisidir. SHA-256 aktarım bütünlüğünü kontrol eder.

## Karar

Operatör, boş ve uygulamaya bağlanmamış hedefi servis rollerini yedeğin kaynak kurulumuyla eşleyerek hazırlar. Komut sabit dosya adları, desteklenen manifest biçimi, nesne sayısı, arşiv başlığı ve özetini doğrular. Doğrulanan arşivin özel geçici kopyası PostgreSQL'e verilir.

Hedefte bir işlem kilidi eşzamanlı WrongForm geri yüklemelerini engeller. Kullanıcı şeması ve nesneleri olan hedef reddedilir. `pg_restore --single-transaction --exit-on-error` doğrudan hedefe yükler. Arşivdeki sahiplik ve erişim izinleri geri yüklenir. Komut, hedefi oluşturma veya temizleme seçenekleri kullanmaz.

## Sonuçlar

Operatör özel geçici kopya için yeterli disk alanı ayırır. Kurulum anahtarları, roller ve harici depolama içeriği kendi yedeklerinden hazırlanır. [PostgreSQL pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html)
