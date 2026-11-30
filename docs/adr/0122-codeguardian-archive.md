# 0122 — CodeGuardian geliştirme arşivi

Durum: Kabul edildi

## Bağlam

Faz 1 doğrulaması `@oxog/codeguardian@1.0.2` kullanır. npm paket ve arşiv uçları bu sürüm için 404 döndü. Kaynak depo arşivlenmiş durumda ve derleme çıktısı kaynak ağacında yer almıyor.

## Karar

- Daha önce npm'den indirilen MIT lisanslı arşivi `tooling/vendor/` altında geliştirme bağımlılığı olarak sakla.
- Arşiv daha önce kilit dosyasındaki `sha512-6Orx6Lmk1Izjejm3kTN+1rHDJKMytTb7O8c7oYSClZOS3MDmjOMs51lvDYMtBIg40doFmBeBo3Xp9Ff+yMipzQ==` özetiyle eşleşir. pnpm dosya bağımlılığında aynı bütünlük özeti kayıtlıdır.
- Mimari kurallar `pnpm codeguardian` ile çalışır. CodeGuardian üretim imajına alınmaz.

## Sonuçlar

Temiz kurulum CodeGuardian için npm uç noktasına ihtiyaç duymaz. Yeni bir CodeGuardian dağıtımı kullanılacağında kural uyumu ve TypeScript API'si ADR 0001'e göre denetlenir. [Kaynak depo](https://github.com/ersinkoc/CodeGuardian)
