# ADR 0652 — Taranmış sayfaların sırasını iş kaydında koru

Durum: Kabul edildi

## Bağlam

Tek bir form, farklı dosyalardaki taranmış sayfalardan oluşabilir. PDF işleri ve belge yerleşimi aynı iş kaydını kullanır.

## Karar

Görsel iş birden on sayfaya kadar sıralı ve benzersiz kaynak alır. İlk kimlik iş kaydında, tüm sıralı kimlikler kuruluş kapsamlı sayfa tablosunda tutulur. Her kaynak iş başlatma, okuma, öneriyi kabul ve model erişimi için yetki, sahiplik ve dosya taramasından geçer. Özel depodaki baytların özeti doğrulanır. Durağan PNG, JPEG ve WebP için mevcut 8 milyon piksel baskı sınırı uygulanır.

## Sonuçlar

Mevcut işler PDF olarak açılır. Görüntü işi PDF renderer çağırmaz. Belge düzenleyicisindeki kaynak PDF bağlantısı PDF işlerinde sunulur.
