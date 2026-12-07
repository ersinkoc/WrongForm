# ADR 0596 — Platform AI kullanım raporu

Durum: Kabul edildi

## Bağlam

Kuruluş yöneticisi kendi kullanımını görebiliyor. Platform yöneticisi kuruluşların hangi aylarda kullanım ve maliyet oluşturduğunu aynı muhasebe ölçüleriyle görmeli.

## Karar

Var olan doğrulanmış platform oturumu, mevcut platform veritabanı bağlantısıyla aylık AI makbuzlarını kuruluşlara göre toplar. Rapor, kapanan denemesi olan kuruluşların kimliğini, güncel adını ve ölçü toplamlarını verir.

Kuruluş kimliğine göre sıralanan imleç seçili UTC ayına bağlıdır. Her sayfanın genel toplamı aynı veritabanı ifadesinde ayın tamamından hesaplanır. Rapor yalnız toplu muhasebe verisini taşır.

## Sonuçlar

Platform yöneticisi ay ve sayfa seçebilir. Kuruluş oturumlarının erişimi kendi kuruluş raporuyla sınırlıdır.
