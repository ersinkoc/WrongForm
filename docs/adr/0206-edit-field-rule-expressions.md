# 0206 — Alan kuralının WFX ifadesini düzenle

Durum: Kabul edildi

## Bağlam

Görsel denetimler yaygın bir karşılaştırmayı kuruyor. Birleşik, iç içe veya bağlam içeren koşullar için kullanıcı aynı kuralın WFX kaynağına erişebilmelidir.

## Karar

- Görsel ve İfade sekmeleri aynı kayıtlı kuralı açar. Görsele sığmayan ifade WFX sekmesinde düzenlenir.
- Girdi mevcut parser ile denetlenir. Sözdizimi hatası satır ve karakteri gösterir. Kaydetmeden önce bütün aday şema motorun tip ve döngü denetiminden geçer.
- Geçerli ifade mevcut geri alınabilir taslak işlemini kullanır. Kaydedilen ifade görsel alt kümeye uyduğunda görsel denetimler yeniden açılır.

## Sonuçlar

Şema içe aktarmadan karma koşullar yazılabilir. Sözdizimi renklendirme ve otomatik tamamlama ifade düzenleyicisinin sonraki işleridir.
