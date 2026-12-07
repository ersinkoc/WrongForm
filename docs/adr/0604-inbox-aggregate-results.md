# ADR 0604 — Yanıt ekranında toplama grafikleri

Durum: Kabul edildi

## Bağlam

Kullanıcı, yanıt listesinde çalışırken istatistik sorabilir ve sonucu klavye veya dokunmatik ekranla inceleyebilir.

## Karar

Kuruluşun AI izni olan kullanıcı aynı yanıt ekranında soru iletişim kutusunu açar. Soru gönderimi iptal edilebilir. Sonuç başlığı, açıklaması ve erişilebilir tablosu görüntülenir. Küçük grup çıkarıldığında hazır bir durum metni de gösterilir.

Tek boyut ve tek sayısal metrik varsa bar ve çizgi grafikleri gösterilebilir. Pasta grafiği yalnız negatif olmayan ve pozitif toplamı olan değerler içindir. Eksik hücreler, iki boyut, uyumsuz metrikler veya boş veri için tablo görünümü kullanılır.

## Sonuçlar

Grafikler harici grafik paketine ihtiyaç duymaz. Uzun tablolar kutu içinde kayar ve sayfanın yatay boyutunu değiştirmez. Soru ve sonuç yalnız açık arayüz oturumunda tutulur.
