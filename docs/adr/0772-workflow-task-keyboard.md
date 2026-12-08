# ADR 0772 — Kuruluş görev kutusunda klavye ile karar

Durum: Kabul edildi

## Bağlam

Birden çok açık göreve karar veren üye odağı her kayıttan sonra tekrar kurmak zorunda kalır.

## Karar

- Açık görev formu yeterli girdi varken Ctrl veya Command ile Enter tuşunu olağan gönderme düğmesi gibi işler.
- Sunucu işlemi başarıyla tamamlayınca odak görünür sıradaki açık görevin karar seçicisine geçer. Son satır tamamlanınca odak açık görev bölümüne döner.
- Hata, eksik karar ve eksik yorum mevcut formda kalır. Yanıt filtresi ve karar izinleri aynı görev ucundan alınır.

## Sonuçlar

Üye her işlemi ayrı doğrular ve sonraki göreve klavyeyle geçer.
