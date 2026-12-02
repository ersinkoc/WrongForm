# 0218 — Biçimli metni yapılandırılmış bloklarla sakla

Durum: Kabul edildi

## Bağlam

Uzun form yanıtlarında kalın veya eğik yazı, liste ve web bağlantısı gerekebilir. Form verisi farklı arayüz ve dışa aktarım araçlarında kullanılabilmelidir.

## Karar

- Alanın veri biçimi paragraf ve düz liste bloklarından oluşur. Her metin parçası isteğe bağlı kalın, eğik ve mutlak HTTP(S) bağlantısı taşır. Motor ve sunucu bu sınırlı Vld şemasını kullanır.
- Lexical React düzenleyici odak, seçim, klavye, IME, liste ve bağlantı komutlarını yönetir. Radix araç çubuğu yalnız açık biçimleri gösterir. Yapıştırma düz metin olarak işlenir ve düzenleyicinin dahili JSON'u saklanmaz.
- Metin sınırı düz metnin UTF-16 birimlerine uygulanır. Boş paragraflar tek başına cevap sayılmaz. Her geçerli belge düz metin olarak dışa aktarılabilir.
- Lexical paketleri MIT lisanslıdır. Saklanan şema bir editör sürümüne bağlanmaz.

## Sonuçlar

Önizleme ve asıl form aynı React denetimini kullanır. Salt okunur içerik Vld doğrulamasından geçen bloklarla çizilir.

- [Lexical serileştirme modeli](https://lexical.dev/docs/serialization)
- [Radix araç çubuğu erişilebilirliği](https://www.radix-ui.com/primitives/docs/components/toolbar)
