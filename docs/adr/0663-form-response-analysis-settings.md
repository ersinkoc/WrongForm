# ADR 0663 — Form ayarlarında yanıt analizini yapılandır

Durum: Kabul edildi

## Bağlam

Formu hazırlayan kişi hangi metinlerin özetleneceğini veya sınıflandırılacağını ve işlemin ne zaman çalışacağını seçebilmelidir.

## Karar

Form ayarlarında yanıt analizi sekmesi etkin kök metin alanlarını gösterir. Özet için kelime sınırı, sınıflandırma için benzersiz etiket anahtarı ve açıklaması belirlenir. İkisi ayrı açılır ve otomatik başlatma seçimlidir. Kaydetme mevcut taslak işlemini kullanır. Eşzamanlı analiz ayarı değiştiğinde yeniden yükleme gerekir.

## Sonuçlar

Ayarlar yayınla yeni yanıtlara geçer. Mevcut belge çıkarım ayarları kendi anahtarlarında kalır.
