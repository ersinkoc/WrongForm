# ADR 0979 — Katılımcı ve yanıt kayıtlarını özel hedefe kopyalama

Durum: Kabul edildi

## Bağlam

Katılımcı oturumu yayımlanmış form ve erişim bağlantısına bağlıdır. Yanıt ve olay kimlik dizinleri PostgreSQL tetikleyicileriyle canlı tablolardan oluşur.

## Karar

`copy-responses --offline` form içeriği hazır hedefe oturumları, taslakları, doğrulamaları, form sayaçlarını, yanıtları, olayları ve çıkarımları bağımlılık sırasıyla aktarır. Kopyalama kuruluş kapsamlı kaynak anlık görüntüsü ve tek hedef transaction'ı kullanır. PostgreSQL satır biçimi JSON, şifreli baytlar ve zaman hassasiyetini korur.

Hedefte normal yabancı anahtarlar, satır sınırları ve tetikleyiciler çalışır. Kopya sonunda hedefin yanıt ve olay kimlik dizinleri canlı satırlardan türetilen değerlerle doğrulanır. Bu, daha eski paylaşılan veritabanında henüz doldurulmamış kimliklerin hedefte oluşturulmasını da kapsar. Bölüm geçişinde ayrılan varsayılan tablolar ve eski gölgeler bakım kataloğuna aittir.

## Sonuçlar

Kurulum, kullanılan aylık hedef bölümlerini bakım penceresinden önce hazırlar. Mevcut farklı veya fazla satırlar işlemin tamamını geri alır. Dosya depolaması, saklama işleri ve iş akışı durumları kendi veri gruplarıyla ele alınır.
