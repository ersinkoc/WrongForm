# 0015 — Yorumlayıcı bağlamı ve bütçesi

Durum: Kabul edildi

## Bağlam

Tek ifade, hem bir form hücresi hem de yerinde değerlendirilen bir kural olabilir. Eklenti fonksiyonlarının tembel argümanları aynı bütçede kalmalıdır.

## Karar

Yorumlayıcı değerleri ve çalışma bağlamını açık giriş olarak alır. AST ziyaretleri, yapısal eşitlik ve desen geçişleri aynı sayaçta sınırlanır. Bilinen datetime tiplerinde sıralama UTC üzerinden yapılır.

## Sonuçlar

Hücre motoru tam ve artımlı çalıştırmada aynı yorumlayıcıyı ve tanılama kodlarını kullanabilir. Eklenti fonksiyonu hatası değeri `null` yapar ve tanılama üretir.
