# ADR 0978 — Kuruluş form içeriğini özel hedefe kopyalama

Durum: Kabul edildi

## Bağlam

Form düzenleyicisinin içeriği kuruluş kapsamlı tablolar arasında bağımlıdır. Varsayılan erişim bağlantısı form eklenirken PostgreSQL tetikleyicisiyle oluşur. Çalışma alanının etkin üstü ekleme sırasında denetlenir.

## Karar

`copy-forms --offline` çalışma alanlarını kökten başlayarak, temaları ve blok sürümlerini bağımlılık sırasıyla aktarır. Form taslağı, yayımlanmış sürüm, düzenleme işlemleri, budanmış işlem kimlikleri ve erişim bağlantıları aynı hedef transaction'ındadır. Satır biçimi kaynak ve hedefin PostgreSQL kataloğunda doğrulanır. Yazım yalnız adı önceden belirlenmiş tablolarda, kesin kuruluş eşitliğiyle yapılır.

Tetikleyiciler ve yabancı anahtarlar etkin kalır. Yeni eklenen formların bu işlemde üretilen varsayılan bağlantıları kaynaktaki değerleriyle doldurulur. Eş satırlar yeniden kullanılabilir. Çelişen mevcut satır, eksik kaynak bağlantısı, beklenmeyen kuruluş kaydı veya fazla hedef satırı transaction'ı geri alır.

## Sonuçlar

Kaynak satırlar ve yönlendirme korunur. Medya nesneleri ve dosya başvuruları, yanıtlar ve üyelik kayıtları kendi veri gruplarıyla ele alınır.
