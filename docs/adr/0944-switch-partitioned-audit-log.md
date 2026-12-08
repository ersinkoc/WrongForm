# ADR 0944 — Doğrulanmış denetim bölümlerini etkinleştirme

Durum: Kabul edildi

## Bağlam

Gölge denetim tablosu kimlikler, zincir özetleri ve satır içeriğiyle birlikte doğrulanmıştır. Geçiş, denetim bölümlemesini destekleyen uygulama dağıtıldıktan sonra çalıştırılır.

## Karar

Operatör kısa bir işlemle doğrulanan bölümlü tabloyu etkin ada geçirir. Boş varsayılan bölüm ayrılır. Yeni tablonun zincir hesaplaması mevcut JSON ve özet biçimini korur. Etkin tablo yeni zincir ve kimliği yazar, önceki özel tablo yalnız yeni denetim satırının kopyasını alır. Alt tablolar da değişiklik ve boşaltmaya karşı korunur.

## Sonuçlar

Kuruluş ve platform zincirleri geçiş anında devam eder. Uygulama yalnız etkin tabloya ulaşır. Eski kopya ve denetim zinciri saklanır. Geçiş komutu tekrar çalıştırılabilir.
