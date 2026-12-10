# ADR 1284 — Tasarım tuvalinde sayfaları ve form araçlarını grupla

Durum: Kabul edildi

## Bağlam

Tuvalde sayfa şeridi, form ayarları, yorumlar ve kontroller tek bir esnek sırada sarılıyor. Masaüstünde düğmeler aralıklı ve değişken konumda görünüyor. Dar ekranda sayfa yönü ve form eylemleri birbirine karışıyor.

## Karar

Sayfa şeridi kendi üst satırında kalır. Form eylemleri altında sol veya sağdan sola dillerde başlangıca hizalanan erişilebilir bir grup oluşturur ve birlikte sarılır. Kayıt durumu, form adı ve görünüm sekmeleri ADR 0693 kuralını korur. Masaüstünde başlık satırları arasındaki boşluk azaltılır.

## Sonuçlar

Mevcut düğmelerin adları, sırası ve klavye işlemleri korunur. Üretim ve Vite düzenleyici senaryoları sayfa şeridinin eylemlerden önce çizildiğini ve 390 pikselde eylemlerin sığdığını doğrular.
